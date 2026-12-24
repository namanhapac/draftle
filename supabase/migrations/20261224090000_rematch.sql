-- Rematch after a quick game: the same two clubs and rules, and a new draft.
-- The first manager to ask opens the new game and waits in its lobby; when the other one
-- says yes the draft starts by itself. Against a bot it starts straight away.

alter table public.games
  add column if not exists rematch_id uuid references public.games (id) on delete set null,
  add column if not exists rematch_of uuid references public.games (id) on delete set null;
create index if not exists games_rematch_id_idx on public.games (rematch_id) where rematch_id is not null;
create index if not exists games_rematch_of_idx on public.games (rematch_of) where rematch_of is not null;

-- The start of a draft, shared by the host's button and a rematch. Callers check who may do it.
create or replace function public._start_draft(p_game_id uuid)
returns public.games
language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  starts timestamptz := now() + interval '10 seconds';
begin
  update public.clubs c
  set draft_position = o.pos
  from (
    select id, (row_number() over (order by random()) - 1)::smallint as pos
    from public.clubs where game_id = p_game_id
  ) o
  where c.id = o.id;

  update public.games
  set status = 'drafting', pick_no = 0, started_at = now(), draft_starts_at = starts,
      pick_deadline = starts + make_interval(secs => pick_seconds)
  where id = p_game_id
  returning * into g;
  return g;
end;
$$;

create or replace function public.start_draft(p_game_id uuid)
returns public.games
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  n integer;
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
  return public._start_draft(g.id);
end;
$$;

-- A club as it was, with an empty squad, in another game.
create or replace function public._copy_club(p_club_id uuid, p_game_id uuid, p_budget_m integer)
returns void
language sql security definer set search_path = '' as $$
  insert into public.clubs (game_id, owner_id, is_bot, manager_name, manager_look, philosophy, name, short_code,
    primary_color, secondary_color, home_ground, club_look, nickname, founded, budget_left_m)
  select p_game_id, owner_id, is_bot, manager_name, manager_look, philosophy, name, short_code,
    primary_color, secondary_color, home_ground, club_look, nickname, founded, p_budget_m
  from public.clubs where id = p_club_id;
$$;

create or replace function public.rematch(p_game_id uuid)
returns public.games
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  r public.games;
  mine public.clubs;
  other public.clubs;
  n integer;
  base text;
  nth integer;
begin
  -- both managers can press at once: the second waits here, then joins the first one's game
  select * into g from public.games where id = p_game_id for update;
  if not found then
    raise exception 'game not found' using errcode = 'P0002';
  end if;
  select * into mine from public.clubs where game_id = g.id and owner_id = uid;
  if not found then
    raise exception 'you are not in this game' using errcode = '42501';
  end if;
  if g.mode <> 'quick' or g.status <> 'finished' then
    raise exception 'a rematch follows a finished quick game';
  end if;
  select * into other from public.clubs where game_id = g.id and id <> mine.id limit 1;

  if g.rematch_id is not null then
    select * into r from public.games where id = g.rematch_id for update;
    if exists (select 1 from public.clubs where game_id = r.id and owner_id = uid) then
      return r;
    end if;
    select count(*) into n from public.clubs where game_id = r.id;
    if r.status = 'lobby' and n < r.max_players then
      perform public._copy_club(mine.id, r.id, r.budget_m);
      if r.mode = 'quick' and n + 1 >= r.min_players then
        r := public._start_draft(r.id);
      end if;
      return r;
    end if;
    -- it went ahead without you: ask for a new one below
  end if;

  base := regexp_replace(g.name, ' · rematch( \d+)?$', '');
  nth := case when g.name = base then 1
    else coalesce(substring(g.name from ' · rematch (\d{1,4})$')::integer, 1) + 1 end;
  insert into public.games (name, mode, host_id, lobby_code, min_players, max_players, budget_m, squad_size, pick_seconds,
    region, legs, knockout, bot_level, team_talks, test_engine, rematch_of)
  values (left(base, 44) || ' · rematch' || case when nth > 1 then ' ' || nth else '' end,
    'quick', uid, public.new_lobby_code(), 2, 2, g.budget_m, g.squad_size, g.pick_seconds,
    g.region, g.legs, g.knockout, g.bot_level, g.team_talks, g.test_engine, g.id)
  returning * into r;
  perform public._copy_club(mine.id, r.id, r.budget_m);
  update public.games set rematch_id = r.id where id = g.id;

  if other.is_bot then
    perform public._copy_club(other.id, r.id, r.budget_m);
    r := public._start_draft(r.id);
  end if;
  return r;
end;
$$;

revoke all on function public._start_draft(uuid) from public, anon, authenticated;
revoke all on function public._copy_club(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.rematch(uuid) from public, anon;
grant execute on function public.rematch(uuid) to authenticated;
grant execute on function public.start_draft(uuid) to authenticated;
