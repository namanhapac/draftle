-- DRAFTLE initial schema
--
-- Model (from onboarding/new-player-flow.md):
--   * one account (auth.users + profiles) can be in many games
--   * each game (league / tournament / quick) is its own universe
--   * a player creates a new club inside every game they join
--   * clubs draft real footballers (fictional prices) in a snake draft
--   * matches are simulated server-side; we store seed + team sheets + event log
--
-- Security model:
--   * every table has RLS on
--   * clients READ through RLS; game state CHANGES go through security definer
--     functions (create_game, join_game, start_draft, make_pick, auto_pick) that
--     check the rules, so nobody can pick out of turn or overspend
--   * match results, payments and the ratings import are written only by the
--     server with the service role key

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

create type public.game_mode as enum ('league', 'tournament', 'quick');
create type public.game_status as enum ('lobby', 'drafting', 'in_season', 'finished');
create type public.fixture_status as enum ('scheduled', 'playing', 'played');
create type public.plan_tier as enum ('free', 'pro');

-- ---------------------------------------------------------------------------
-- Profiles (one per account)
-- ---------------------------------------------------------------------------

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default 'Manager' check (char_length(display_name) between 1 and 40),
  favorite_team text check (char_length(favorite_team) <= 60),
  plan public.plan_tier not null default 'free',
  polar_customer_id text unique,
  created_at timestamptz not null default now()
);

-- Create a profile row whenever someone signs up (email or Google).
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, favorite_team)
  values (
    new.id,
    coalesce(
      nullif(left(new.raw_user_meta_data ->> 'display_name', 40), ''),
      nullif(left(new.raw_user_meta_data ->> 'full_name', 40), ''),
      nullif(left(split_part(new.email, '@', 1), 40), ''),
      'Manager'
    ),
    nullif(left(new.raw_user_meta_data ->> 'favorite_team', 60), '')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Footballers (the player database, written by the nightly ratings import)
-- ---------------------------------------------------------------------------

create table public.footballers (
  id text primary key,                         -- stable slug, e.g. 'pedri'
  name text not null,
  short_name text not null,
  nation text not null,
  club text,
  league text,
  roles text[] not null check (cardinality(roles) > 0),   -- engine Role[], natural role first
  attrs jsonb not null,                        -- engine Attributes (1..20 scale)
  form numeric(3, 1) not null default 0 check (form between -3 and 3),
  splits jsonb,                                -- engine CompetitionSplit per competition
  spells jsonb not null default '[]'::jsonb,   -- club / national team history for chemistry
  kit_number smallint,
  price_m integer not null check (price_m > 0), -- fictional price in millions
  active boolean not null default true,        -- false = no longer in the draft pool
  source_ids jsonb not null default '{}'::jsonb, -- e.g. {"fotmob": 123, "sofascore": 456}
  ratings_updated_at timestamptz not null default now()
);

create index footballers_active_price_idx on public.footballers (active, price_m desc);

-- ---------------------------------------------------------------------------
-- Games, clubs, draft
-- ---------------------------------------------------------------------------

create table public.games (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  mode public.game_mode not null,
  status public.game_status not null default 'lobby',
  host_id uuid not null references auth.users (id) on delete cascade,
  lobby_code text not null unique,             -- e.g. DRFT-7K2
  min_players smallint not null default 4 check (min_players between 2 and 20),
  max_players smallint not null default 8 check (max_players between 2 and 20),
  budget_m integer not null default 200 check (budget_m between 50 and 2000),
  squad_size smallint not null default 18 check (squad_size between 11 and 30),
  draft_type text not null default 'snake' check (draft_type in ('snake')),
  pick_seconds smallint not null default 45 check (pick_seconds between 10 and 600),
  pick_no integer not null default 0,          -- next pick (0-based) while drafting
  pick_deadline timestamptz,                   -- when the current pick auto-picks
  created_at timestamptz not null default now(),
  started_at timestamptz,
  check (max_players >= min_players)
);

create index games_host_idx on public.games (host_id);

create table public.clubs (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  short_code text not null check (short_code ~ '^[A-Z]{3}$'),
  primary_color text not null default '#1f6feb' check (primary_color ~ '^#[0-9a-fA-F]{6}$'),
  secondary_color text not null default '#ffffff' check (secondary_color ~ '^#[0-9a-fA-F]{6}$'),
  home_ground text check (char_length(home_ground) <= 60),
  draft_position smallint,                     -- 0-based, set when the draft starts
  budget_left_m integer not null,
  -- lineup (step 8: auto XI + Defensive / Balanced / Attacking)
  formation text not null default '4-3-3',
  starting_xi text[] not null default '{}',
  bench text[] not null default '{}',
  mentality text not null default 'balanced' check (mentality in ('defensive', 'balanced', 'attacking')),
  tactics jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (game_id, owner_id),
  unique (game_id, name),
  unique (game_id, draft_position)
);

create index clubs_owner_idx on public.clubs (owner_id);

create table public.draft_picks (
  id bigint generated always as identity primary key,
  game_id uuid not null references public.games (id) on delete cascade,
  club_id uuid not null references public.clubs (id) on delete cascade,
  footballer_id text not null references public.footballers (id),
  pick_no integer not null,
  price_m integer not null,
  auto boolean not null default false,
  picked_at timestamptz not null default now(),
  unique (game_id, footballer_id),
  unique (game_id, pick_no)
);

create index draft_picks_club_idx on public.draft_picks (club_id);

-- ---------------------------------------------------------------------------
-- Fixtures and matches (match ledger)
-- ---------------------------------------------------------------------------

create table public.fixtures (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  matchday smallint not null,
  home_club_id uuid not null references public.clubs (id) on delete cascade,
  away_club_id uuid not null references public.clubs (id) on delete cascade,
  status public.fixture_status not null default 'scheduled',
  home_score smallint,
  away_score smallint,
  played_at timestamptz,
  check (home_club_id <> away_club_id)
);

create index fixtures_game_idx on public.fixtures (game_id, matchday);

-- One row per played fixture. seed + engine_version + both team sheets are
-- enough to re-run the match and redraw every frame, so frames are not stored.
create table public.matches (
  fixture_id uuid primary key references public.fixtures (id) on delete cascade,
  game_id uuid not null references public.games (id) on delete cascade,
  seed bigint not null,
  engine_version text not null,
  home_sheet jsonb not null,
  away_sheet jsonb not null,
  home_score smallint not null,
  away_score smallint not null,
  events jsonb not null,        -- the event ledger (source of truth for stats)
  stats jsonb not null,         -- team stats derived from the ledger
  player_lines jsonb not null,  -- player ratings derived from the ledger
  created_at timestamptz not null default now()
);

create index matches_game_idx on public.matches (game_id);

-- ---------------------------------------------------------------------------
-- Payments (Polar) and jobs
-- ---------------------------------------------------------------------------

create table public.subscriptions (
  id text primary key,                         -- Polar subscription or order id
  user_id uuid not null references auth.users (id) on delete cascade,
  polar_customer_id text not null,
  product_id text not null,
  status text not null,                        -- Polar status: active, canceled, revoked, paid ...
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  updated_at timestamptz not null default now()
);

create index subscriptions_user_idx on public.subscriptions (user_id);

create table public.import_runs (
  id bigint generated always as identity primary key,
  execution_id text unique,                    -- Vercel schedule executionId, for idempotency
  source text not null,
  status text not null default 'running' check (status in ('running', 'ok', 'failed', 'skipped')),
  rows_upserted integer not null default 0,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Is the current user in this game? (security definer so RLS policies can call
-- it without recursing into clubs' own policy)
create function public.is_game_member(gid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.clubs c
    where c.game_id = gid and c.owner_id = (select auth.uid())
  );
$$;

-- Which draft position picks at pick number p in a snake draft with n clubs.
create function public.snake_position(p integer, n integer)
returns integer
language sql
immutable
as $$
  select case when (p / n) % 2 = 0 then p % n else n - 1 - (p % n) end;
$$;

create function public.new_lobby_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no 0/O/1/I
  code text;
begin
  loop
    code := 'DRFT-';
    for i in 1..3 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.games g where g.lobby_code = code);
  end loop;
  return code;
end;
$$;

-- ---------------------------------------------------------------------------
-- Game actions (called from the app with supabase.rpc)
-- ---------------------------------------------------------------------------

-- Step 3 + 4: create a game and the host's club in one go.
create function public.create_game(
  p_name text,
  p_mode public.game_mode,
  p_club_name text,
  p_club_short text,
  p_primary_color text default '#1f6feb',
  p_secondary_color text default '#ffffff',
  p_home_ground text default null,
  p_min_players smallint default 4,
  p_budget_m integer default 200,
  p_squad_size smallint default 18
)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
begin
  if uid is null then
    raise exception 'sign in to create a game' using errcode = '28000';
  end if;

  insert into public.games (name, mode, host_id, lobby_code, min_players, max_players, budget_m, squad_size)
  values (p_name, p_mode, uid, public.new_lobby_code(), p_min_players, greatest(p_min_players, 8), p_budget_m, p_squad_size)
  returning * into g;

  insert into public.clubs (game_id, owner_id, name, short_code, primary_color, secondary_color, home_ground, budget_left_m)
  values (g.id, uid, p_club_name, upper(p_club_short), p_primary_color, p_secondary_color, p_home_ground, g.budget_m);

  return g;
end;
$$;

-- Join with a lobby code and create a club in that game.
create function public.join_game(
  p_lobby_code text,
  p_club_name text,
  p_club_short text,
  p_primary_color text default '#d73a49',
  p_secondary_color text default '#ffffff',
  p_home_ground text default null
)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  n integer;
begin
  if uid is null then
    raise exception 'sign in to join a game' using errcode = '28000';
  end if;

  select * into g from public.games where lobby_code = upper(trim(p_lobby_code)) for update;
  if not found then
    raise exception 'no game with that code' using errcode = 'P0002';
  end if;
  if g.status <> 'lobby' then
    raise exception 'this game has already started';
  end if;
  if exists (select 1 from public.clubs where game_id = g.id and owner_id = uid) then
    return g; -- already in
  end if;
  select count(*) into n from public.clubs where game_id = g.id;
  if n >= g.max_players then
    raise exception 'this game is full';
  end if;

  insert into public.clubs (game_id, owner_id, name, short_code, primary_color, secondary_color, home_ground, budget_left_m)
  values (g.id, uid, p_club_name, upper(p_club_short), p_primary_color, p_secondary_color, p_home_ground, g.budget_m);

  return g;
end;
$$;

-- Host starts the draft: random draft order, first pick clock starts.
create function public.start_draft(p_game_id uuid)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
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

  update public.clubs c
  set draft_position = o.pos
  from (
    select id, (row_number() over (order by random()) - 1)::smallint as pos
    from public.clubs where game_id = g.id
  ) o
  where c.id = o.id;

  update public.games
  set status = 'drafting', pick_no = 0, started_at = now(),
      pick_deadline = now() + make_interval(secs => pick_seconds)
  where id = g.id
  returning * into g;

  return g;
end;
$$;

-- Round robin fixtures (circle method). Double round robin for leagues,
-- single for tournament and quick games until those formats are decided.
create function public.generate_fixtures(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
  ids uuid[];
  n integer;
  rounds integer;
  legs integer;
  r integer;
  i integer;
  a uuid;
  b uuid;
  rot uuid[];
begin
  select * into g from public.games where id = p_game_id;
  select array_agg(id order by draft_position) into ids from public.clubs where game_id = p_game_id;
  n := cardinality(ids);
  if n % 2 = 1 then
    ids := ids || null::uuid; -- bye
    n := n + 1;
  end if;
  rounds := n - 1;
  legs := case when g.mode = 'league' then 2 else 1 end;

  for leg in 0..legs - 1 loop
    rot := ids;
    for r in 0..rounds - 1 loop
      for i in 1..n / 2 loop
        a := rot[i];
        b := rot[n + 1 - i];
        if a is not null and b is not null then
          -- alternate home and away by round and by leg
          if (r + leg) % 2 = 0 then
            insert into public.fixtures (game_id, matchday, home_club_id, away_club_id)
            values (p_game_id, leg * rounds + r + 1, a, b);
          else
            insert into public.fixtures (game_id, matchday, home_club_id, away_club_id)
            values (p_game_id, leg * rounds + r + 1, b, a);
          end if;
        end if;
      end loop;
      -- rotate everyone but the first
      rot := array[rot[1]] || rot[n:n] || rot[2:n - 1];
    end loop;
  end loop;
end;
$$;

-- Internal: what a club must keep back to fill its remaining slots with the
-- cheapest players still available (so a squad can always be completed).
create function public._reserve_needed(p_game_id uuid, p_slots integer, p_exclude text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(price_m), 0)::integer from (
    select f.price_m from public.footballers f
    where f.active and f.id <> p_exclude
      and not exists (select 1 from public.draft_picks dp where dp.game_id = p_game_id and dp.footballer_id = f.id)
    order by f.price_m
    limit greatest(p_slots, 0)
  ) cheapest;
$$;

-- Internal: record a pick for whoever is on the clock and advance the draft.
create function public._record_pick(g public.games, p_footballer_id text, p_auto boolean)
returns public.draft_picks
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
  club public.clubs;
  f public.footballers;
  owned integer;
  slots_after integer;
  pick public.draft_picks;
  total integer;
begin
  select count(*) into n from public.clubs where game_id = g.id;
  select * into club from public.clubs
  where game_id = g.id and draft_position = public.snake_position(g.pick_no, n)
  for update;

  select * into f from public.footballers where id = p_footballer_id and active;
  if not found then
    raise exception 'that player is not in the draft pool';
  end if;
  if exists (select 1 from public.draft_picks where game_id = g.id and footballer_id = f.id) then
    raise exception '% has already been picked', f.name;
  end if;

  select count(*) into owned from public.draft_picks where club_id = club.id;
  if owned >= g.squad_size then
    raise exception 'squad is full';
  end if;
  -- the club must still be able to fill its remaining slots afterwards
  slots_after := g.squad_size - owned - 1;
  if club.budget_left_m - f.price_m < public._reserve_needed(g.id, slots_after, f.id) then
    raise exception 'not enough budget for % (%M left, keep enough to fill your squad)', f.name, club.budget_left_m;
  end if;

  insert into public.draft_picks (game_id, club_id, footballer_id, pick_no, price_m, auto)
  values (g.id, club.id, f.id, g.pick_no, f.price_m, p_auto)
  returning * into pick;

  update public.clubs set budget_left_m = budget_left_m - f.price_m where id = club.id;

  total := n * g.squad_size;
  if g.pick_no + 1 >= total then
    update public.games set status = 'in_season', pick_no = g.pick_no + 1, pick_deadline = null where id = g.id;
    perform public.generate_fixtures(g.id);
  else
    update public.games
    set pick_no = g.pick_no + 1, pick_deadline = now() + make_interval(secs => g.pick_seconds)
    where id = g.id;
  end if;

  return pick;
end;
$$;

-- Step 7: the manager on the clock picks a player.
create function public.make_pick(p_game_id uuid, p_footballer_id text)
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
  select count(*) into n from public.clubs where game_id = g.id;
  select owner_id into on_clock from public.clubs
  where game_id = g.id and draft_position = public.snake_position(g.pick_no, n);
  if on_clock is distinct from uid then
    raise exception 'it is not your pick' using errcode = '42501';
  end if;
  return public._record_pick(g, p_footballer_id, false);
end;
$$;

-- Auto pick when the clock runs out. Any manager in the game may call it once
-- the deadline has passed (the draft room calls it when the timer hits zero).
-- Picks the best player within a fair share of the remaining budget (up to
-- twice budget / slots left), taking a goalkeeper first if the club has none.
create function public.auto_pick(p_game_id uuid)
returns public.draft_picks
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
  n integer;
  club public.clubs;
  owned integer;
  has_gk boolean;
  choice text;
  slots_left integer;
  cap integer;
begin
  if not public.is_game_member(p_game_id) then
    raise exception 'not in this game' using errcode = '42501';
  end if;
  select * into g from public.games where id = p_game_id for update;
  if g.status <> 'drafting' then
    raise exception 'this game is not drafting';
  end if;
  if g.pick_deadline > now() then
    raise exception 'the clock has not run out yet';
  end if;

  select count(*) into n from public.clubs where game_id = g.id;
  select * into club from public.clubs where game_id = g.id and draft_position = public.snake_position(g.pick_no, n);
  select count(*) into owned from public.draft_picks where club_id = club.id;
  select exists (
    select 1 from public.draft_picks dp join public.footballers f on f.id = dp.footballer_id
    where dp.club_id = club.id and f.roles[1] = 'GK'
  ) into has_gk;

  slots_left := g.squad_size - owned;
  cap := least(
    club.budget_left_m - public._reserve_needed(g.id, slots_left - 1, ''),
    greatest(1, (club.budget_left_m * 2) / slots_left)
  );

  select f.id into choice
  from public.footballers f
  where f.active
    and not exists (select 1 from public.draft_picks dp where dp.game_id = g.id and dp.footballer_id = f.id)
    and f.price_m <= cap
  order by (not has_gk and f.roles[1] = 'GK') desc, f.price_m desc, f.id
  limit 1;

  if choice is null then
    -- nothing under the cap: take the cheapest player available
    select f.id into choice
    from public.footballers f
    where f.active
      and not exists (select 1 from public.draft_picks dp where dp.game_id = g.id and dp.footballer_id = f.id)
    order by f.price_m, f.id
    limit 1;
  end if;

  if choice is null then
    raise exception 'no affordable player left';
  end if;
  return public._record_pick(g, choice, true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.footballers enable row level security;
alter table public.games enable row level security;
alter table public.clubs enable row level security;
alter table public.draft_picks enable row level security;
alter table public.fixtures enable row level security;
alter table public.matches enable row level security;
alter table public.subscriptions enable row level security;
alter table public.import_runs enable row level security;

-- profiles: signed-in users can see display names (needed in lobbies);
-- you can only edit your own name and favorite team (plan is server-only).
create policy "profiles are readable by signed-in users" on public.profiles
  for select to authenticated using (true);
create policy "update own profile" on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- footballers: anyone can browse the player pool, even signed out.
create policy "player pool is public" on public.footballers
  for select to anon, authenticated using (active);

-- games: members only. Joining by code goes through join_game().
create policy "members read their games" on public.games
  for select to authenticated using (public.is_game_member(id));

-- clubs: members see every club in their game; you edit your own club.
create policy "members read clubs" on public.clubs
  for select to authenticated using (public.is_game_member(game_id));
create policy "update own club" on public.clubs
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create policy "members read picks" on public.draft_picks
  for select to authenticated using (public.is_game_member(game_id));
create policy "members read fixtures" on public.fixtures
  for select to authenticated using (public.is_game_member(game_id));
create policy "members read matches" on public.matches
  for select to authenticated using (public.is_game_member(game_id));

create policy "read own subscriptions" on public.subscriptions
  for select to authenticated using (user_id = (select auth.uid()));

-- import_runs: no policies, service role only.

-- ---------------------------------------------------------------------------
-- Grants (explicit, so this works whether or not the project auto-exposes
-- new tables to the Data API)
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant usage on schema public to anon, authenticated, service_role;

grant select on public.footballers to anon, authenticated;
grant select on public.profiles, public.games, public.clubs, public.draft_picks,
  public.fixtures, public.matches, public.subscriptions to authenticated;

-- column-level update rights: plan, budget, draft position etc. stay server-only
grant update (display_name, favorite_team) on public.profiles to authenticated;
grant update (name, short_code, primary_color, secondary_color, home_ground,
  formation, starting_xi, bench, mentality, tactics) on public.clubs to authenticated;

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

grant execute on function public.create_game(text, public.game_mode, text, text, text, text, text, smallint, integer, smallint) to authenticated;
grant execute on function public.join_game(text, text, text, text, text, text) to authenticated;
grant execute on function public.start_draft(uuid) to authenticated;
grant execute on function public.make_pick(uuid, text) to authenticated;
grant execute on function public.auto_pick(uuid) to authenticated;
grant execute on function public.snake_position(integer, integer) to anon, authenticated;
-- is_game_member is used inside RLS policies, so the caller role needs execute
grant execute on function public.is_game_member(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: the draft room and lobby subscribe to these
-- ---------------------------------------------------------------------------

alter publication supabase_realtime add table public.games, public.clubs, public.draft_picks, public.fixtures;
