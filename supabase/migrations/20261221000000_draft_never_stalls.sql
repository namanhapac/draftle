-- A draft that never stalls.
--
-- 1. The draft opens with a 10-second "draft starts in" countdown: start_draft
--    sets draft_starts_at, and nobody (person or bot) can pick before it.
-- 2. The server auto-picks on a timer. A pg_cron job runs every 2 seconds and
--    makes the pick for any draft whose clock has run out, so a draft keeps
--    moving when every draft room is closed, and a returning manager no longer
--    sees their pick made the moment the page opens. Bots on the clock (5 s
--    deadline) are picked by the same job when no draft room is open.

alter table public.games add column if not exists draft_starts_at timestamptz;

comment on column public.games.draft_starts_at is
  'When the first pick clock starts. The draft room shows a countdown until then.';

-- Host starts the draft: random draft order, a 10-second countdown, then the
-- first pick clock.
create or replace function public.start_draft(p_game_id uuid)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  n integer;
  starts timestamptz := now() + interval '10 seconds';
begin
  select * into g from public.games where id = p_game_id for update;
  if not found or g.host_id is distinct from uid then
    raise exception 'only the host can start the draft' using errcode = '42501';
  end if;
  if g.status <> 'lobby' then
    raise exception 'the draft has already started';
  end if;
  select count(*) into n from public.clubs where game_id = g.id;
  if n < g.min_players then
    raise exception 'need at least % managers to start', g.min_players;
  end if;

  update public.clubs c
  set draft_position = o.pos
  from (
    select id, (row_number() over (order by random()) - 1)::smallint as pos
    from public.clubs where game_id = g.id
  ) o
  where c.id = o.id;

  update public.games
  set status = 'drafting', pick_no = 0, started_at = now(), draft_starts_at = starts,
      pick_deadline = starts + make_interval(secs => pick_seconds)
  where id = g.id
  returning * into g;

  return g;
end;
$$;

-- A bot on the clock gets 5 seconds from when picking is allowed.
create or replace function public._bot_pick_deadline()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if new.status = 'drafting' and new.pick_deadline is not null
     and new.pick_deadline is distinct from old.pick_deadline then
    select count(*) into n from public.clubs where game_id = new.id;
    if exists (
      select 1 from public.clubs
      where game_id = new.id and is_bot and draft_position = public.snake_position(new.pick_no, n)
    ) then
      new.pick_deadline := least(
        new.pick_deadline,
        greatest(now(), coalesce(new.draft_starts_at, now())) + interval '5 seconds'
      );
    end if;
  end if;
  return new;
end;
$$;

-- The manager on the clock picks a player (not during the start countdown).
create or replace function public.make_pick(p_game_id uuid, p_footballer_id text)
returns public.draft_picks
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  n integer;
  on_clock uuid;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found or g.status <> 'drafting' then
    raise exception 'this game is not drafting';
  end if;
  if g.draft_starts_at > now() then
    raise exception 'the draft starts in a moment';
  end if;
  select count(*) into n from public.clubs where game_id = g.id;
  select owner_id into on_clock from public.clubs
  where game_id = g.id and draft_position = public.snake_position(g.pick_no, n);
  if on_clock is distinct from uid then
    raise exception 'it is not your pick' using errcode = '42501';
  end if;
  return public._record_pick(g, p_footballer_id, false);
end;
$$;

-- Auto pick when the clock runs out (any manager's open draft room may ask).
create or replace function public.auto_pick(p_game_id uuid)
returns public.draft_picks
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
  n integer;
  club public.clubs;
begin
  if not public.is_game_member(p_game_id) then
    raise exception 'not in this game' using errcode = '42501';
  end if;
  select * into g from public.games where id = p_game_id for update;
  if g.status <> 'drafting' then
    raise exception 'this game is not drafting';
  end if;
  if g.draft_starts_at > now() then
    raise exception 'the draft starts in a moment';
  end if;
  select count(*) into n from public.clubs where game_id = g.id;
  select * into club from public.clubs where game_id = g.id and draft_position = public.snake_position(g.pick_no, n);
  if g.pick_deadline > now() and not club.is_bot then
    raise exception 'the clock has not run out yet';
  end if;
  return public._record_pick(g, public._auto_choice(g, club), true);
end;
$$;

-- A bot on the clock picks after a short beat (open draft rooms ask; the pick
-- number guard makes repeats harmless). Waits for the start countdown.
create or replace function public.bot_pick(p_game_id uuid, p_pick_no integer)
returns public.draft_picks
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
  n integer;
  club public.clubs;
begin
  if not public.is_game_member(p_game_id) then
    raise exception 'not in this game' using errcode = '42501';
  end if;
  select * into g from public.games where id = p_game_id for update;
  if g.status <> 'drafting' or g.pick_no <> p_pick_no or g.draft_starts_at > now() then
    return null;
  end if;
  select count(*) into n from public.clubs where game_id = g.id;
  select * into club from public.clubs where game_id = g.id and draft_position = public.snake_position(g.pick_no, n);
  if not club.is_bot then
    return null;
  end if;
  return public._record_pick(g, public._auto_choice(g, club), true);
end;
$$;

-- Server timer: make the pick for every draft whose clock has run out. Rows an
-- open draft room is already picking for are skipped (skip locked) and caught
-- on the next run. One game's error never blocks the others.
create or replace function public._draft_tick()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
  n integer;
  club public.clubs;
  made integer := 0;
begin
  for g in
    select * from public.games
    where status = 'drafting' and pick_deadline <= now()
      and (draft_starts_at is null or draft_starts_at <= now())
    order by pick_deadline
    for update skip locked
  loop
    begin
      select count(*) into n from public.clubs where game_id = g.id;
      select * into club from public.clubs where game_id = g.id and draft_position = public.snake_position(g.pick_no, n);
      perform public._record_pick(g, public._auto_choice(g, club), true);
      made := made + 1;
    exception when others then
      raise warning 'draft tick: game % pick %: %', g.id, g.pick_no, sqlerrm;
    end;
  end loop;
  return made;
end;
$$;

revoke all on function public._draft_tick() from public, anon, authenticated;
revoke all on function public._bot_pick_deadline() from public, anon, authenticated;
grant execute on function public.start_draft(uuid) to authenticated;
grant execute on function public.make_pick(uuid, text) to authenticated;
grant execute on function public.auto_pick(uuid) to authenticated;
grant execute on function public.bot_pick(uuid, integer) to authenticated;

create index if not exists games_drafting_deadline on public.games (pick_deadline) where status = 'drafting';

-- Run the timer every 2 seconds.
create extension if not exists pg_cron;
select cron.schedule('draft-tick', '2 seconds', 'select public._draft_tick()');

-- pg_cron logs every run; a 2-second job would add ~43,000 rows a day, so keep
-- only the last hour.
select cron.schedule('cron-log-cleanup', '17 * * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '1 hour'$$);
