-- The first five minutes: a visitor drafts eleven and plays a rival before
-- making an account. The server plays the match and keeps it here; signing up
-- turns it into a real (finished) quick game with "claim_first_run".
-- Nobody signs in for this, so both tables are closed to the browser: only the
-- server (service role) reads and writes them.

create table public.first_runs (
  id uuid primary key default gen_random_uuid(),   -- known only to the player: whoever has it can keep the club
  code text not null unique,                       -- public: the shared result page /r/<code>
  seed integer not null,                           -- the deal (lib/first/deal.ts)
  picks smallint[] not null check (cardinality(picks) = 11),
  card jsonb not null,                             -- the result card: clubs, score, scorers, star, XI
  match jsonb,                                     -- the whole match, until the club is kept or 14 days pass
  asker text,                                      -- hashed address, for the hourly limit; cleared with the match
  owner_id uuid references auth.users (id) on delete set null,
  game_id uuid references public.games (id) on delete set null,
  created_at timestamptz not null default now()
);
create index first_runs_asker_idx on public.first_runs (asker, created_at) where asker is not null;
create index first_runs_owner_idx on public.first_runs (owner_id);
create index first_runs_game_idx on public.first_runs (game_id);
create index first_runs_created_idx on public.first_runs (created_at);

-- How far new players get. "visit" is a random number made for one browser tab.
create table public.first_steps (
  visit uuid not null,
  step text not null check (step in ('landed', 'picked', 'drafted', 'kicked_off', 'finished', 'rematch', 'shared', 'keep', 'kept')),
  at timestamptz not null default now(),
  primary key (visit, step)
);
create index first_steps_at_idx on public.first_steps (at);

alter table public.first_runs enable row level security;  -- no policies: server only
alter table public.first_steps enable row level security;
revoke all on public.first_runs, public.first_steps from anon, authenticated;
grant all on public.first_runs, public.first_steps to service_role;

-- Keep your club: the match becomes a finished quick game on the player's account.
-- Returns the game. Keeping it again returns the same game.
create function public.claim_first_run(p_run uuid, p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.first_runs;
  g uuid;
  club_ids uuid[] := array[]::uuid[];
  cid uuid;
  c jsonb;
  f uuid;
  m jsonb;
  side int;
begin
  select * into r from public.first_runs where id = p_run for update;
  if not found then raise exception 'That club is gone'; end if;
  if r.owner_id is not null then
    if r.owner_id <> p_user then raise exception 'Someone else kept that club'; end if;
    return r.game_id;
  end if;
  if r.match is null then raise exception 'That club is gone'; end if;
  m := r.match;

  insert into public.games (name, mode, status, host_id, lobby_code, min_players, max_players, budget_m, squad_size, pick_no, legs, started_at)
  values (left((m #>> '{clubs,0,name}') || ' v ' || (m #>> '{clubs,1,name}'), 60), 'quick', 'finished', p_user, public.new_lobby_code(), 2, 2,
          (m ->> 'budget')::int, 11, 22, 1, r.created_at)
  returning id into g;

  for side in 0..1 loop
    c := m -> 'clubs' -> side;
    insert into public.clubs (game_id, owner_id, is_bot, name, short_code, primary_color, secondary_color, home_ground, nickname, founded, club_look,
                              manager_name, manager_look, draft_position, budget_left_m, formation, starting_xi)
    values (g, case when side = 0 then p_user end, side = 1, c ->> 'name', c ->> 'short', c ->> 'primary', c ->> 'secondary', c ->> 'ground', c ->> 'nick',
            (c ->> 'est')::smallint, nullif(c -> 'look', 'null'::jsonb), c ->> 'manager', nullif(c -> 'managerLook', 'null'::jsonb), side, (c ->> 'left')::int, m ->> 'formation',
            array(select jsonb_array_elements_text(c -> 'xi')))
    returning id into cid;
    club_ids := club_ids || cid;
    insert into public.draft_picks (game_id, club_id, footballer_id, pick_no, price_m)
    select g, cid, p.value ->> 'id', (p.ordinality - 1)::int * 2 + side, (p.value ->> 'price')::int
    from jsonb_array_elements(c -> 'picks') with ordinality p;
  end loop;

  insert into public.fixtures (game_id, matchday, home_club_id, away_club_id, status, home_score, away_score, played_at, winner_club_id)
  values (g, 1, club_ids[1], club_ids[2], 'played', (m #>> '{score,0}')::smallint, (m #>> '{score,1}')::smallint, r.created_at,
          case sign((m #>> '{score,0}')::int - (m #>> '{score,1}')::int) when 1 then club_ids[1] when -1 then club_ids[2] end)
  returning id into f;
  insert into public.matches (fixture_id, game_id, seed, engine_version, home_sheet, away_sheet, home_score, away_score, events, stats, player_lines)
  values (f, g, (m ->> 'seed')::bigint, m ->> 'engine', m #> '{sheets,0}', m #> '{sheets,1}', (m #>> '{score,0}')::smallint, (m #>> '{score,1}')::smallint,
          m -> 'events', m -> 'stats', m -> 'lines');

  update public.first_runs set owner_id = p_user, game_id = g, match = null, asker = null where id = p_run;
  return g;
end;
$$;
revoke all on function public.claim_first_run(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_first_run(uuid, uuid) to service_role;

-- Staff: how many visits reached each step.
create function public.admin_first_steps(p_days integer default 7)
returns table (step text, visits bigint)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'staff only' using errcode = '42501';
  end if;
  return query
    select s.step, count(*) from public.first_steps s
    where s.at > now() - make_interval(days => p_days)
    group by s.step;
end;
$$;
revoke all on function public.admin_first_steps(integer) from public, anon;
grant execute on function public.admin_first_steps(integer) to authenticated;

-- Matches nobody kept are dropped after 14 days (the small result card stays, so
-- shared links keep working), step counts after 180.
select cron.schedule('first-run-cleanup', '23 3 * * *', $$
  update public.first_runs set match = null, asker = null where match is not null and created_at < now() - interval '14 days';
  delete from public.first_steps where at < now() - interval '180 days';
$$);
