-- Automatic picks that build a team.
--
-- * Every automatic pick (bots, and managers whose clock ran out) now drafts to
--   the club's formation: first a player for each open place in the starting
--   eleven, then a bench with cover for every line and a second keeper.
-- * A bot gets its formation when the draft starts, from five shapes that hold
--   up in the engine, so bots no longer all play 4-3-3.
-- * Bot level now changes how well a bot drafts. Easy goes mostly by the price
--   tag, hard goes by the rating and spots bargains, normal is in between.
--   (Before, every level went by price, and squads came out equally strong.)
-- * A place that is hard to fill well goes first: a player counts for how much
--   better he is than what would still be left in his position a round later.

-- The eleven positions of a formation. Same shapes as FORMATIONS in
-- src/lib/engine/formations.ts: change both together.
create function public._formation_roles(p_formation text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_formation
    when '4-2-3-1'  then '{GK,LB,CB,CB,RB,DM,DM,LW,AM,RW,ST}'
    when '4-4-2'    then '{GK,LB,CB,CB,RB,LW,CM,CM,RW,ST,ST}'
    when '4-4-2 ◇'  then '{GK,LB,CB,CB,RB,DM,CM,CM,AM,ST,ST}'
    when '4-1-4-1'  then '{GK,LB,CB,CB,RB,DM,LW,CM,CM,RW,ST}'
    when '4-4-1-1'  then '{GK,LB,CB,CB,RB,LW,CM,CM,RW,AM,ST}'
    when '4-3-1-2'  then '{GK,LB,CB,CB,RB,CM,DM,CM,AM,ST,ST}'
    when '4-3-2-1'  then '{GK,LB,CB,CB,RB,CM,DM,CM,AM,AM,ST}'
    when '3-5-2'    then '{GK,CB,CB,CB,LB,DM,CM,RB,AM,ST,ST}'
    when '3-4-3'    then '{GK,CB,CB,CB,LB,CM,CM,RB,LW,ST,RW}'
    when '3-4-2-1'  then '{GK,CB,CB,CB,LB,CM,CM,RB,AM,AM,ST}'
    when '3-4-1-2'  then '{GK,CB,CB,CB,LB,CM,CM,RB,AM,ST,ST}'
    when '5-3-2'    then '{GK,LB,CB,CB,CB,RB,CM,DM,CM,ST,ST}'
    when '5-4-1'    then '{GK,LB,CB,CB,CB,RB,LW,CM,CM,RW,ST}'
    else                 '{GK,LB,CB,CB,RB,DM,CM,CM,LW,ST,RW}'  -- 4-3-3
  end::text[];
$$;

-- Bots get their formation as the draft starts (whoever added them): dealt from
-- a shuffled list, so two bots only share one when there are more than five.
create function public._bots_choose_formation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  shapes text[];
begin
  select array_agg(s order by random()) into shapes
  from unnest(array['4-3-3', '4-2-3-1', '4-4-2', '4-4-1-1', '3-4-3']) s;
  update public.clubs c set formation = shapes[1 + b.i % 5]
  from (
    select id, (row_number() over (order by draft_position, id) - 1)::integer as i
    from public.clubs where game_id = new.id and is_bot
  ) b
  where c.id = b.id;
  return null;
end;
$$;

create trigger games_bots_choose_formation
  after update of status on public.games
  for each row when (old.status = 'lobby' and new.status = 'drafting')
  execute function public._bots_choose_formation();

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
    where f.active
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
    where f.active
      and not exists (select 1 from public.draft_picks dp where dp.game_id = g.id and dp.footballer_id = f.id)
      and f.price_m <= spendable
    order by (f.roles && open_roles) desc, f.overall desc nulls last, f.id
    limit 1;
  end if;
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

revoke all on function public._formation_roles(text) from public, anon, authenticated;
revoke all on function public._bots_choose_formation() from public, anon, authenticated;
revoke all on function public._auto_choice(public.games, public.clubs) from public, anon, authenticated;

-- Only the old _auto_choice used these.
drop function if exists public._squad_plan(integer);
drop function if exists public._role_bucket(text);
