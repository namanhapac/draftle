-- Injured players: a game rule the host sets in the lobby. On (as it was), a player
-- who is injured in real life can be drafted and plays. Off, he can't be drafted,
-- by a manager, a bot or the clock. It is decided at the pick: a player who gets
-- injured after he was drafted stays in the squad.
alter table public.games add column injured_players boolean not null default true;

comment on column public.games.injured_players is
  'Whether players who are out injured in real life can be drafted.';

-- Listed as missing his club's next match. A doubtful player still counts as fit.
create function public._injured(p_stats jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_stats -> 'out' ->> 'type', '') = 'Missing Fixture';
$$;

create function public.set_injured_players(p_game_id uuid, p_on boolean)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found or g.host_id is distinct from uid then
    raise exception 'only the host can change this' using errcode = '42501';
  end if;
  if g.status <> 'lobby' then
    raise exception 'the draft has already started';
  end if;
  update public.games set injured_players = coalesce(p_on, g.injured_players) where id = p_game_id returning * into g;
  return g;
end;
$$;

-- What a club keeps back for its empty places: only players it could still draft.
create or replace function public._reserve_needed(p_game_id uuid, p_slots integer, p_exclude text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(price_m), 0)::integer from (
    select f.price_m from public.footballers f
    where f.active and f.id <> p_exclude
      and (not public._injured(f.season_stats) or (select g.injured_players from public.games g where g.id = p_game_id))
      and not exists (select 1 from public.draft_picks dp where dp.game_id = p_game_id and dp.footballer_id = f.id)
    order by f.price_m
    limit greatest(p_slots, 0)
  ) cheapest;
$$;

-- As before, and an injured player is refused when the game leaves them out.
create or replace function public._record_pick(g public.games, p_footballer_id text, p_auto boolean)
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
  if not g.injured_players and public._injured(f.season_stats) then
    raise exception '% is injured and can''t play in this game', f.name;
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

-- As before, choosing only from players this game allows.
create or replace function public._auto_choice(g public.games, club public.clubs)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  shape text[] := public._formation_roles(club.formation);
  open_roles text[];           -- places in the eleven nobody fills yet
  spare text[] := '{}';        -- first positions of the players on the bench
  bench_lines text[];          -- lines with the least cover
  owned integer := 0;
  keepers integer := 0;
  slots_left integer;
  bench_left integer;
  n_clubs integer;
  spendable integer;           -- most that still leaves enough to fill the squad
  cap integer;
  lvl text;
  eye numeric;                 -- 1 = goes by rating, 0 = goes by price tag
  noise numeric;
  reach numeric;               -- how many fair shares one starter may cost
  at integer;
  p record;
  r text;
  choice text;
begin
  select count(*) into n_clubs from public.clubs where game_id = g.id;

  -- A manager whose clock ran out gets a normal bot's judgement, without the luck.
  lvl := case when club.is_bot then g.bot_level else 'normal' end;
  eye := case lvl when 'easy' then 0 when 'hard' then 1 else 0.15 end;
  noise := case when not club.is_bot then 0 when lvl = 'easy' then 10 when lvl = 'hard' then 2 else 8 end;
  reach := case when club.is_bot then 1.5 + random() * 1.5 else 2 end;

  -- Who plays where so far. In pick order, each takes his own position if it is
  -- open, else another he can play, so a new pick never pushes anyone out.
  open_roles := shape;
  for p in
    select f.roles from public.draft_picks dp join public.footballers f on f.id = dp.footballer_id
    where dp.club_id = club.id order by dp.pick_no
  loop
    owned := owned + 1;
    if p.roles[1] = 'GK' then keepers := keepers + 1; end if;
    at := null;
    foreach r in array p.roles loop
      at := array_position(open_roles, r);
      exit when at is not null;
    end loop;
    if at is not null then
      open_roles := open_roles[:at - 1] || open_roles[at + 1:];
    else
      spare := spare || p.roles[1];
    end if;
  end loop;

  slots_left := g.squad_size - owned;
  spendable := club.budget_left_m - public._reserve_needed(g.id, slots_left - 1, '');
  if cardinality(open_roles) > 0 then
    -- How much of the money goes on the eleven: easy bots spend the same on the
    -- bench, normal ones a little less, hard ones next to nothing.
    bench_left := greatest(0, slots_left - cardinality(open_roles));
    cap := floor(club.budget_left_m * reach
      / (cardinality(open_roles) + bench_left * case lvl when 'easy' then 1 when 'hard' then 0.1 else 0.75 end));
  else
    cap := (club.budget_left_m * 2) / slots_left;
    if g.squad_size >= 16 and keepers < 2 and slots_left = 1 then
      bench_lines := '{GK}';
    else
      select array_agg(line) into bench_lines from (
        select l.line, rank() over (order by (select count(*) from unnest(spare) s where s = any (l.roles))) as rk
        from (values ('DEF', '{CB,LB,RB}'::text[]), ('MID', '{DM,CM,AM}'), ('ATT', '{LW,RW,ST}')) l(line, roles)
      ) x where rk = 1;
    end if;
  end if;
  cap := least(spendable, greatest(1, cap));

  with free as (
    select f.id, f.roles, f.price_m, coalesce(f.overall, 60)::numeric as overall,
      case when f.roles[1] = 'GK' then 'GK' when f.roles[1] in ('CB', 'LB', 'RB') then 'DEF'
           when f.roles[1] in ('DM', 'CM', 'AM') then 'MID' else 'ATT' end as line
    from public.footballers f
    where f.active and (g.injured_players or not public._injured(f.season_stats))
      and not exists (select 1 from public.draft_picks dp where dp.game_id = g.id and dp.footballer_id = f.id)
  ),
  tag as (  -- the rating a price tag usually buys
    select regr_slope(overall, ln(price_m)) as a, regr_intercept(overall, ln(price_m)) as b from free where price_m > 0
  ),
  judged as (
    select f.*, eye * f.overall + (1 - eye) * coalesce(t.b + t.a * ln(greatest(f.price_m, 1)), f.overall) as worth
    from free f cross join tag t
    where f.price_m <= cap
  ),
  ranked as (
    select j.*, coalesce(
      nth_value(j.worth, n_clubs + 1) over w, last_value(j.worth) over w
    ) as later
    from judged j
    window w as (partition by j.roles[1] order by j.worth desc, j.id rows between unbounded preceding and unbounded following)
  )
  select k.id into choice
  from ranked k
  where case when cardinality(open_roles) > 0 then k.roles && open_roles else k.line = any (bench_lines) end
  order by k.worth - k.later + (random() - 0.5) * 2 * noise
    - case
        when cardinality(open_roles) > 0 then case when k.roles[1] = any (open_roles) then 0 else 3 end
        else 4 * (select count(*) from unnest(spare) s where s = k.roles[1])
          + case when k.roles && shape then 0 else 3 end
      end desc, k.price_m desc, k.id
  limit 1;

  -- Nobody for that place within the fair share: anyone who fits it and can be
  -- afforded, then the cheapest player left.
  if choice is null then
    select f.id into choice
    from public.footballers f
    where f.active and (g.injured_players or not public._injured(f.season_stats))
      and not exists (select 1 from public.draft_picks dp where dp.game_id = g.id and dp.footballer_id = f.id)
      and f.price_m <= spendable
    order by (f.roles && open_roles) desc, f.overall desc nulls last, f.id
    limit 1;
  end if;
  if choice is null then
    select f.id into choice
    from public.footballers f
    where f.active and (g.injured_players or not public._injured(f.season_stats))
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

-- As before, and the next game keeps this rule too.
create or replace function public.rematch(p_game_id uuid)
returns public.games
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  r public.games;
  mine public.clubs;
  other public.clubs;
  word text;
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
  if g.status <> 'finished' then
    raise exception 'this game is not finished yet';
  end if;
  if g.mode = 'quick' then
    select * into other from public.clubs where game_id = g.id and id <> mine.id limit 1;
  end if;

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

  -- "Sunday league" is followed by "Sunday league · season 2", "X v Y" by "X v Y · rematch"
  word := case when g.mode = 'quick' then ' · rematch' else ' · season' end;
  base := regexp_replace(g.name, word || '( \d+)?$', '');
  nth := case when g.name = base then case when g.mode = 'quick' then 1 else 2 end
    else coalesce(substring(g.name from word || ' (\d{1,4})$')::integer, 1) + 1 end;
  insert into public.games (name, mode, host_id, lobby_code, min_players, max_players, budget_m, squad_size, pick_seconds,
    region, legs, knockout, fill_bots, bot_level, team_talks, injured_players, test_engine, rematch_of)
  values (left(base, 44) || word || case when nth > 1 then ' ' || nth else '' end,
    g.mode, uid, public.new_lobby_code(), g.min_players, g.max_players, g.budget_m, g.squad_size, g.pick_seconds,
    g.region, g.legs, g.knockout, g.fill_bots, g.bot_level, g.team_talks, g.injured_players, g.test_engine, g.id)
  returning * into r;
  perform public._copy_club(mine.id, r.id, r.budget_m);
  update public.games set rematch_id = r.id where id = g.id;

  if g.mode <> 'quick' then
    -- the bots come along at once; the other managers join from the finished game, and the host starts
    perform public._copy_club(c.id, r.id, r.budget_m) from public.clubs c where c.game_id = g.id and c.is_bot;
  elsif other.is_bot then
    perform public._copy_club(other.id, r.id, r.budget_m);
    r := public._start_draft(r.id);
  end if;
  return r;
end;
$$;

revoke all on function public._injured(jsonb) from public, anon, authenticated;
revoke all on function public.set_injured_players(uuid, boolean) from public, anon;
grant execute on function public.set_injured_players(uuid, boolean) to authenticated;
