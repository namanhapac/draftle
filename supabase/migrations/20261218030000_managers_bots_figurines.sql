-- Manager figurines, manager philosophy, bots in games, and the team-only
-- figurine workshop.
--
-- * profiles.manager_look: the manager figurine recipe, {"layers": [...], "bg": n,
--   "picks": {...}}. Layers are cell keys in public/kit/kit-sheet.png.
-- * profiles.philosophy / clubs.philosophy: manager attitude that nudges how the
--   team plays (see src/lib/engine/spatial.ts). Copied to the club when a
--   manager creates or joins a game, so a game keeps the philosophy it began with.
-- * clubs.is_bot: bot managers have no owner. They draft instantly (bot_pick)
--   and play an automatic XI.
-- * figurines: hand-assembled figurine recipes, readable and writable by staff only.

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column manager_look jsonb check (manager_look is null or jsonb_typeof(manager_look) = 'object'),
  add column philosophy text check (philosophy in ('fiery', 'cool', 'motivator', 'showman', 'oldschool', 'gambler')),
  add column is_staff boolean not null default false;

grant update (manager_look, philosophy) on public.profiles to authenticated;

-- Staff: the DRAF-TLE team. Matched by a hash of the account email so the
-- address itself is not in the repo. More staff can be added with an update.
update public.profiles p set is_staff = true
from auth.users u
where u.id = p.id
  and encode(extensions.digest(lower(u.email), 'sha256'), 'hex') = 'bb7d3c8d2b5eb4488c152b0468a7a4f0377b8660c8a30c843b1588cf68194c9e';

create function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select is_staff from public.profiles where id = (select auth.uid())), false);
$$;

-- ---------------------------------------------------------------------------
-- Clubs: bots and philosophy
-- ---------------------------------------------------------------------------

alter table public.clubs alter column owner_id drop not null;
alter table public.clubs
  add column is_bot boolean not null default false,
  add column manager_name text check (char_length(manager_name) <= 40),
  add column manager_look jsonb check (manager_look is null or jsonb_typeof(manager_look) = 'object'),
  add column philosophy text check (philosophy in ('fiery', 'cool', 'motivator', 'showman', 'oldschool', 'gambler')),
  add constraint clubs_owner_or_bot check ((is_bot and owner_id is null) or (not is_bot and owner_id is not null));

-- Internal: add one bot club to a game.
create function public._add_bot(p_game_id uuid)
returns public.clubs
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
  names constant text[] := array['Robo Rovers', 'Circuit City', 'Byte United', 'Pixel Athletic', 'Kernel Town', 'Binary Albion', 'Data Dynamo', 'Cache Wanderers', 'Turbo Town', 'Glitch Rangers', 'Server Albion', 'Logic Lions', 'Vector Villa', 'Syntax FC', 'Modem Town', 'Static Saints', 'Robot Rangers', 'Proxy Park', 'Laser Lads'];
  codes constant text[] := array['ROB', 'CIR', 'BYT', 'PIX', 'KER', 'BIN', 'DAT', 'CAC', 'TUR', 'GLI', 'SER', 'LOG', 'VEC', 'SYN', 'MOD', 'STA', 'RRA', 'PRO', 'LAS'];
  colors constant text[][] := array[
    ['#1D3557', '#F6EEDC'], ['#C42E24', '#F6EEDC'], ['#13563B', '#E9A426'], ['#E9A426', '#22201C'],
    ['#22201C', '#E9A426'], ['#5A5246', '#F6EEDC'], ['#1D3557', '#E9A426'], ['#13563B', '#F6EEDC']];
  looks constant jsonb := '[
    {"layers": ["body-track-3", "head-4", "beard-full-0", "hair-buzz-0", "extra-headset"], "bg": 3},
    {"layers": ["body-coat-1", "head-1", "beard-stub-2", "hair-crop-2", "hat-flatcap"], "bg": 1},
    {"layers": ["body-jumper-2", "head-0", "hair-slick-4", "extra-glasses"], "bg": 4},
    {"layers": ["body-puffer-4", "head-3", "beard-goatee-1", "hair-mohawk-1", "extra-shades"], "bg": 2},
    {"layers": ["body-polo-5", "head-5", "hair-curlyfull-0", "hat-beanie"], "bg": 0},
    {"layers": ["body-suit-1", "head-2", "beard-tache-1", "hair-side-1", "hat-trilby"], "bg": 6},
    {"layers": ["body-track-0", "head-1", "hair-long-3", "hat-cap", "extra-whistle"], "bg": 5}
  ]'::jsonb;
  phils constant text[] := array['fiery', 'cool', 'motivator', 'showman', 'oldschool', 'gambler'];
  n integer;
  bots integer;
  i integer;
  c public.clubs;
begin
  select * into g from public.games where id = p_game_id;
  select count(*), count(*) filter (where is_bot) into n, bots from public.clubs where game_id = p_game_id;
  if n >= g.max_players then
    raise exception 'this game is full';
  end if;
  -- first club name not taken in this game
  select s.i into i from generate_series(1, cardinality(names)) s(i)
  where not exists (select 1 from public.clubs x where x.game_id = p_game_id and x.name = names[s.i])
  order by s.i limit 1;
  if i is null then
    raise exception 'no more bot names';
  end if;

  insert into public.clubs (game_id, owner_id, is_bot, manager_name, manager_look, philosophy, name, short_code,
    primary_color, secondary_color, budget_left_m)
  values (p_game_id, null, true, 'Bot ' || (bots + 1), looks -> ((i - 1) % jsonb_array_length(looks)),
    phils[1 + floor(random() * 6)::int], names[i], codes[i],
    colors[1 + (i - 1) % 8][1], colors[1 + (i - 1) % 8][2], g.budget_m)
  returning * into c;
  return c;
end;
$$;

-- Host adds or removes a bot while the game is in the lobby.
create function public.add_bot(p_game_id uuid)
returns public.clubs
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found or g.host_id is distinct from (select auth.uid()) then
    raise exception 'only the host can add bots' using errcode = '42501';
  end if;
  if g.status <> 'lobby' then
    raise exception 'the draft has already started';
  end if;
  return public._add_bot(g.id);
end;
$$;

create function public.remove_bot(p_club_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.clubs;
  g public.games;
begin
  select * into c from public.clubs where id = p_club_id;
  select * into g from public.games where id = c.game_id for update;
  if not found or g.host_id is distinct from (select auth.uid()) then
    raise exception 'only the host can remove bots' using errcode = '42501';
  end if;
  if g.status <> 'lobby' or not c.is_bot then
    raise exception 'that club cannot be removed';
  end if;
  delete from public.clubs where id = c.id;
end;
$$;

-- create_game gains p_bots and copies the host's philosophy to the club.
drop function public.create_game(text, public.game_mode, text, text, text, text, text, smallint, integer, smallint, smallint);

create function public.create_game(
  p_name text,
  p_mode public.game_mode,
  p_club_name text,
  p_club_short text,
  p_primary_color text default '#1D3557',
  p_secondary_color text default '#F6EEDC',
  p_home_ground text default null,
  p_min_players smallint default 4,
  p_budget_m integer default 200,
  p_squad_size smallint default 18,
  p_pick_seconds smallint default 45,
  p_bots smallint default 0
)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  prof public.profiles;
begin
  if uid is null then
    raise exception 'sign in to create a game' using errcode = '28000';
  end if;
  if p_bots < 0 or p_bots > 19 then
    raise exception 'too many bots';
  end if;
  select * into prof from public.profiles where id = uid;

  insert into public.games (name, mode, host_id, lobby_code, min_players, max_players, budget_m, squad_size, pick_seconds)
  values (p_name, p_mode, uid, public.new_lobby_code(), p_min_players, greatest(p_min_players, 8, p_bots + 1), p_budget_m, p_squad_size, p_pick_seconds)
  returning * into g;

  insert into public.clubs (game_id, owner_id, name, short_code, primary_color, secondary_color, home_ground, budget_left_m, philosophy)
  values (g.id, uid, p_club_name, upper(p_club_short), p_primary_color, p_secondary_color, p_home_ground, g.budget_m, prof.philosophy);

  for i in 1..p_bots loop
    perform public._add_bot(g.id);
  end loop;

  return g;
end;
$$;

create or replace function public.join_game(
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

  insert into public.clubs (game_id, owner_id, name, short_code, primary_color, secondary_color, home_ground, budget_left_m, philosophy)
  values (g.id, uid, p_club_name, upper(p_club_short), p_primary_color, p_secondary_color, p_home_ground, g.budget_m,
    (select philosophy from public.profiles where id = uid));

  return g;
end;
$$;

-- ---------------------------------------------------------------------------
-- Auto picks: shared choice, timed-out humans and bots
-- ---------------------------------------------------------------------------

-- Internal: the player an automatic pick takes for a club. Best player within a
-- fair share of the remaining budget, goalkeeper first if the club has none.
-- Bots add a little noise so they do not all draft alike.
create function public._auto_choice(g public.games, club public.clubs)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  owned integer;
  has_gk boolean;
  slots_left integer;
  cap integer;
  choice text;
begin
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
  order by (not has_gk and f.roles[1] = 'GK') desc,
    case when club.is_bot then f.price_m * (0.8 + random() * 0.4) else f.price_m end desc, f.id
  limit 1;

  if choice is null then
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
  return choice;
end;
$$;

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
  select count(*) into n from public.clubs where game_id = g.id;
  select * into club from public.clubs where game_id = g.id and draft_position = public.snake_position(g.pick_no, n);
  if g.pick_deadline > now() and not club.is_bot then
    raise exception 'the clock has not run out yet';
  end if;
  return public._record_pick(g, public._auto_choice(g, club), true);
end;
$$;

-- A bot on the clock picks right away. Any manager's draft room calls it; the
-- pick number guard makes repeated calls from several browsers harmless.
create function public.bot_pick(p_game_id uuid, p_pick_no integer)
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
  if g.status <> 'drafting' or g.pick_no <> p_pick_no then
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

-- Join preview shows bots by their bot name.
create or replace function public.game_preview(p_lobby_code text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', g.name, 'mode', g.mode, 'status', g.status, 'budget_m', g.budget_m, 'squad_size', g.squad_size,
    'draft_type', g.draft_type, 'pick_seconds', g.pick_seconds, 'min_players', g.min_players, 'max_players', g.max_players,
    'clubs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', c.name, 'short_code', c.short_code, 'primary_color', c.primary_color, 'secondary_color', c.secondary_color,
        'manager', coalesce(p.display_name, c.manager_name), 'bot', c.is_bot,
        'look', coalesce(p.manager_look, c.manager_look), 'host', coalesce(c.owner_id = g.host_id, false)) order by c.created_at)
      from public.clubs c left join public.profiles p on p.id = c.owner_id
      where c.game_id = g.id), '[]'::jsonb))
  from public.games g
  where g.lobby_code = upper(trim(p_lobby_code));
$$;

-- ---------------------------------------------------------------------------
-- Figurine workshop (team only)
-- ---------------------------------------------------------------------------

create table public.figurines (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  kind text not null default 'manager' check (kind in ('manager', 'player', 'bot')),
  ref text check (char_length(ref) <= 80),      -- e.g. footballer id for a player figurine
  recipe jsonb not null check (jsonb_typeof(recipe) = 'object'),
  created_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.figurines enable row level security;
create policy "staff manage figurines" on public.figurines
  for all to authenticated using (public.is_staff()) with check (public.is_staff());
grant select, insert, update, delete on public.figurines to authenticated;
grant all on public.figurines to service_role;

create unique index figurines_kind_ref_idx on public.figurines (kind, ref) where ref is not null;

-- Every manager figurine is kept in the library too (ref = account id), so the
-- team can see and touch up any of them.
create function public.sync_manager_figurine()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.manager_look is not null and new.manager_look is distinct from old.manager_look then
    insert into public.figurines (name, kind, ref, recipe, created_by)
    values (left(new.display_name, 60), 'manager', new.id::text, new.manager_look, new.id)
    on conflict (kind, ref) where ref is not null
    do update set name = excluded.name, recipe = excluded.recipe, updated_at = now();
  end if;
  return new;
end;
$$;

create trigger on_manager_look_change
  after update of manager_look on public.profiles
  for each row execute function public.sync_manager_figurine();

-- The bot line-up, same order as _add_bot.
insert into public.figurines (name, kind, ref, recipe, created_by)
select 'Bot ' || o, 'bot', 'bot-' || o, l, null
from jsonb_array_elements('[
  {"layers": ["body-track-3", "head-4", "beard-full-0", "hair-buzz-0", "extra-headset"], "bg": 3},
  {"layers": ["body-coat-1", "head-1", "beard-stub-2", "hair-crop-2", "hat-flatcap"], "bg": 1},
  {"layers": ["body-jumper-2", "head-0", "hair-slick-4", "extra-glasses"], "bg": 4},
  {"layers": ["body-puffer-4", "head-3", "beard-goatee-1", "hair-mohawk-1", "extra-shades"], "bg": 2},
  {"layers": ["body-polo-5", "head-5", "hair-curlyfull-0", "hat-beanie"], "bg": 0},
  {"layers": ["body-suit-1", "head-2", "beard-tache-1", "hair-side-1", "hat-trilby"], "bg": 6},
  {"layers": ["body-track-0", "head-1", "hair-long-3", "hat-cap", "extra-whistle"], "bg": 5}
]'::jsonb) with ordinality as t(l, o);

-- Staff can put a hand-made figurine on any manager.
create function public.staff_set_manager_look(p_user_id uuid, p_look jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'staff only' using errcode = '42501';
  end if;
  update public.profiles set manager_look = p_look where id = p_user_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke all on function public.is_staff() from public, anon;
revoke all on function public._add_bot(uuid) from public, anon, authenticated;
revoke all on function public.sync_manager_figurine() from public, anon, authenticated;
revoke all on function public._auto_choice(public.games, public.clubs) from public, anon, authenticated;
revoke all on function public.add_bot(uuid) from public, anon;
revoke all on function public.remove_bot(uuid) from public, anon;
revoke all on function public.bot_pick(uuid, integer) from public, anon;
revoke all on function public.staff_set_manager_look(uuid, jsonb) from public, anon;
revoke all on function public.create_game(text, public.game_mode, text, text, text, text, text, smallint, integer, smallint, smallint, smallint) from public, anon;

grant execute on function public.is_staff() to authenticated;
grant execute on function public.add_bot(uuid) to authenticated;
grant execute on function public.remove_bot(uuid) to authenticated;
grant execute on function public.bot_pick(uuid, integer) to authenticated;
grant execute on function public.staff_set_manager_look(uuid, jsonb) to authenticated;
grant execute on function public.create_game(text, public.game_mode, text, text, text, text, text, smallint, integer, smallint, smallint, smallint) to authenticated;
grant execute on all functions in schema public to service_role;
