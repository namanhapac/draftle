-- From Ready to the result you stay in, in every mode.
--
-- * One live match at a time per manager: when a match kicks off, its managers are off ready in
--   their other games, and a kick-off clock running there stops (held_left) until they are back.
-- * match_seen: which managers have their match on screen. A match nobody manages any more plays on
--   by itself to a result (see /api/jobs/move-on).
-- * clubs.left_by: who managed the club before a bot took it over, for the notice.
-- * active_games(): every unfinished game of the caller in one read, for the banner and home.
-- Nothing is deleted.

alter table public.live_matches add column if not exists held_left integer;
comment on column public.live_matches.held_left is 'Seconds left on the kick-off clock while it is on hold: a manager is in another match.';
create index if not exists live_matches_in_play_idx on public.live_matches (phase) where phase in ('first_half', 'halftime', 'second_half');
create index if not exists live_matches_held_idx on public.live_matches (game_id) where held_left is not null;

alter table public.clubs add column if not exists left_by jsonb;
comment on column public.clubs.left_by is 'The manager who left this club to a bot: {name, look}.';

create table if not exists public.match_seen (
  fixture_id uuid not null references public.fixtures (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  seen_at timestamptz not null default now(),
  primary key (fixture_id, user_id)
);
alter table public.match_seen enable row level security;
revoke all on public.match_seen from anon, authenticated;
grant all on public.match_seen to service_role;

-- My match is on my screen (p_here) or I have just left it.
create or replace function public.seen_match(p_fixture_id uuid, p_here boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if not p_here then
    delete from public.match_seen where fixture_id = p_fixture_id and user_id = uid;
    return;
  end if;
  insert into public.match_seen (fixture_id, user_id)
  select f.id, uid from public.fixtures f
  where f.id = p_fixture_id
    and exists (select 1 from public.clubs c where c.id in (f.home_club_id, f.away_club_id) and c.owner_id = uid)
  on conflict (fixture_id, user_id) do update set seen_at = now();
end;
$$;

-- Whether someone is in a live match other than this one.
create or replace function public._playing_elsewhere(p_owner uuid, p_fixture uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.live_matches l
    join public.fixtures f on f.id = l.fixture_id
    join public.clubs c on c.id in (f.home_club_id, f.away_club_id)
    where l.phase in ('first_half', 'halftime', 'second_half')
      and l.fixture_id <> p_fixture and c.owner_id = p_owner and not c.is_bot);
$$;

create or replace function public._manager_elsewhere(p_fixture uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.fixtures f
    join public.clubs c on c.id in (f.home_club_id, f.away_club_id)
    where f.id = p_fixture and c.owner_id is not null and not c.is_bot and public._playing_elsewhere(c.owner_id, f.id));
$$;

-- A kick-off clock that starts while one of the two managers is in another match starts on hold.
create or replace function public._hold_kick_off_clock()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.phase = 'pregame' and new.starts_at is not null and public._manager_elsewhere(new.fixture_id) then
    new.held_left := greatest(60, ceil(extract(epoch from new.starts_at - now())))::integer;
    new.starts_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists live_matches_hold_clock on public.live_matches;
create trigger live_matches_hold_clock before insert or update of starts_at on public.live_matches
  for each row execute function public._hold_kick_off_clock();

-- A match has kicked off: its managers can't be ready anywhere else, and clocks there stop.
create or replace function public._managers_busy()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.live_matches l set
    home_ready = l.home_ready and not (h.owner_id is not null and h.owner_id = any (m.owners)),
    away_ready = l.away_ready and not (a.owner_id is not null and a.owner_id = any (m.owners)),
    held_left = case when l.starts_at is not null then greatest(60, ceil(extract(epoch from l.starts_at - now())))::integer else l.held_left end,
    starts_at = null
  from public.fixtures f, public.clubs h, public.clubs a,
    (select array_agg(c.owner_id) as owners from public.fixtures x join public.clubs c on c.id in (x.home_club_id, x.away_club_id)
     where x.id = new.fixture_id and c.owner_id is not null and not c.is_bot) m
  where l.phase = 'pregame' and l.fixture_id <> new.fixture_id
    and f.id = l.fixture_id and h.id = f.home_club_id and a.id = f.away_club_id
    and (h.owner_id = any (m.owners) or a.owner_id = any (m.owners));
  return null;
end;
$$;
drop trigger if exists live_matches_managers_busy on public.live_matches;
create trigger live_matches_managers_busy after update of phase on public.live_matches
  for each row when (old.phase = 'pregame' and new.phase = 'first_half')
  execute function public._managers_busy();

-- Clocks go on again once both managers are out of their other matches.
create or replace function public._release_held_clocks()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.live_matches l
  set starts_at = now() + make_interval(secs => l.held_left), held_left = null
  where l.held_left is not null and l.phase = 'pregame' and not public._manager_elsewhere(l.fixture_id);
  get diagnostics n = row_count;
  return n;
end;
$$;
select cron.schedule('release-held-clocks', '5 seconds', 'select public._release_held_clocks()');

-- A 1v1 isn't cancelled while one of the two is in another match: they get the full time again.
create or replace function public._cancel_unstarted()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  n integer := 0;
begin
  for g in select * from public.games where cancel_at <= now() for update skip locked loop
    -- someone left since (a bot plays for them), or the match has begun: nothing to cancel
    if g.status = 'in_season' and public._is_human_1v1(g.id)
       and not exists (select 1 from public.fixtures where game_id = g.id and status <> 'scheduled')
       and not exists (select 1 from public.live_matches where game_id = g.id and (home_ready or away_ready)) then
      if exists (select 1 from public.fixtures f where f.game_id = g.id and public._manager_elsewhere(f.id)) then
        update public.games set cancel_at = now() + public._ready_window() where id = g.id;
      else
        update public.games set status = 'cancelled', cancel_at = null where id = g.id;
        n := n + 1;
      end if;
    else
      update public.games set cancel_at = null where id = g.id;
    end if;
  end loop;
  return n;
end;
$$;

-- A final waits for both finalists for as long as it takes.
update public.live_matches l set starts_at = null
from public.fixtures f where f.id = l.fixture_id and f.stage = 'final' and l.phase = 'pregame' and l.starts_at is not null;

-- The managers of a game who are in a live match of another game.
create or replace function public.managers_elsewhere(p_game_id uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select distinct c.owner_id
  from public.clubs c
  join public.clubs o on o.owner_id = c.owner_id and o.game_id <> c.game_id and not o.is_bot
  join public.fixtures f on f.game_id = o.game_id and o.id in (f.home_club_id, f.away_club_id)
  join public.live_matches l on l.fixture_id = f.id and l.phase in ('first_half', 'halftime', 'second_half')
  where c.game_id = p_game_id and not c.is_bot and public.is_game_member(p_game_id);
$$;

create or replace function public.active_games()
returns jsonb language sql stable security definer set search_path = '' as $$
  with mine as (
    select g.* from public.games g
    join public.clubs c on c.game_id = g.id and c.owner_id = (select auth.uid())
    where g.status in ('lobby', 'drafting', 'in_season')
  )
  select jsonb_build_object(
    'games', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'mode', mode, 'status', status, 'host_id', host_id, 'lobby_code', lobby_code,
      'max_players', max_players, 'squad_size', squad_size, 'pick_no', pick_no, 'pick_deadline', pick_deadline, 'cancel_at', cancel_at,
      'created_at', created_at, 'started_at', started_at)) from mine), '[]'),
    'clubs', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'game_id', c.game_id, 'name', c.name, 'owner_id', c.owner_id, 'is_bot', c.is_bot,
      'manager', case when c.is_bot then c.manager_name else p.display_name end, 'look', case when c.is_bot then c.manager_look else p.manager_look end,
      'draft_position', c.draft_position, 'primary_color', c.primary_color, 'secondary_color', c.secondary_color, 'club_look', c.club_look, 'created_at', c.created_at,
      'elsewhere', coalesce(c.owner_id in (select public.managers_elsewhere(c.game_id)), false)))
      from public.clubs c left join public.profiles p on p.id = c.owner_id where c.game_id in (select id from mine)), '[]'),
    'fixtures', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'game_id', f.game_id, 'matchday', f.matchday, 'stage', f.stage, 'group_label', f.group_label,
      'home_club_id', f.home_club_id, 'away_club_id', f.away_club_id, 'status', f.status))
      from public.fixtures f where f.game_id in (select id from mine) and f.status <> 'played'), '[]'),
    'lives', coalesce((select jsonb_agg(jsonb_build_object('fixture_id', l.fixture_id, 'phase', l.phase, 'home_ready', l.home_ready, 'away_ready', l.away_ready,
      'starts_at', l.starts_at, 'held_left', l.held_left))
      from public.live_matches l where l.game_id in (select id from mine) and l.phase <> 'done'), '[]'));
$$;

-- Leaving after the draft has started: as before, and the club remembers who left it.
create or replace function public.leave_game(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  mine public.clubs;
  next_host uuid;
  bots integer;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found then
    raise exception 'game not found' using errcode = 'P0002';
  end if;
  select * into mine from public.clubs where game_id = g.id and owner_id = uid;
  if not found then
    raise exception 'you are not in this game' using errcode = '42501';
  end if;

  select owner_id into next_host from public.clubs
  where game_id = g.id and owner_id is not null and owner_id <> uid
  order by created_at
  limit 1;

  if g.status = 'lobby' then
    if next_host is null then
      delete from public.games where id = g.id;
      return;
    end if;
    delete from public.clubs where id = mine.id;
  else
    select count(*) into bots from public.clubs where game_id = g.id and is_bot;
    update public.clubs
    set owner_id = null,
        is_bot = true,
        left_by = (select jsonb_build_object('name', p.display_name, 'look', p.manager_look) from public.profiles p where p.id = uid),
        manager_name = 'Bot ' || (bots + 1),
        manager_look = '{"layers": ["body-track-3", "head-4", "beard-full-0", "hair-buzz-0", "extra-headset"], "bg": 3}'::jsonb
    where id = mine.id;
  end if;

  if g.host_id = uid and next_host is not null then
    update public.games set host_id = next_host where id = g.id;
  end if;
end;
$$;

revoke all on function public._playing_elsewhere(uuid, uuid) from public, anon, authenticated;
revoke all on function public._manager_elsewhere(uuid) from public, anon, authenticated;
revoke all on function public._hold_kick_off_clock() from public, anon, authenticated;
revoke all on function public._managers_busy() from public, anon, authenticated;
revoke all on function public._release_held_clocks() from public, anon, authenticated;
revoke all on function public.seen_match(uuid, boolean) from public, anon;
revoke all on function public.managers_elsewhere(uuid) from public, anon;
revoke all on function public.active_games() from public, anon;
grant execute on function public.seen_match(uuid, boolean) to authenticated;
grant execute on function public.managers_elsewhere(uuid) to authenticated;
grant execute on function public.active_games() to authenticated;
