-- New game settings: seats, empty seats filled by bots at kick-off, league rounds,
-- tournament knockouts and bot level. All are host-only and lobby-only.

alter table public.games
  add column if not exists legs smallint not null default 2 check (legs in (1, 2)),
  add column if not exists knockout text not null default 'semis' check (knockout in ('semis', 'final')),
  add column if not exists fill_bots boolean not null default false,
  add column if not exists bot_level text not null default 'normal' check (bot_level in ('easy', 'normal', 'hard'));

create or replace function public.update_game_rules(
  p_game_id uuid,
  p_max_players smallint default null,
  p_fill_bots boolean default null,
  p_legs smallint default null,
  p_knockout text default null,
  p_bot_level text default null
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
  select * into g from public.games where id = p_game_id for update;
  if not found or g.host_id is distinct from uid then
    raise exception 'only the host can change the settings' using errcode = '42501';
  end if;
  if g.status <> 'lobby' then
    raise exception 'the draft has already started';
  end if;
  select count(*) into n from public.clubs where game_id = p_game_id;
  if p_max_players is not null and g.mode <> 'quick' then
    if p_max_players < 4 or p_max_players > 8 then raise exception 'seats must be 4 to 8'; end if;
    if p_max_players < n then raise exception 'there are already % managers in this lobby', n; end if;
  end if;

  update public.games set
    max_players = case when g.mode = 'quick' or p_max_players is null then g.max_players else p_max_players end,
    min_players = case when g.mode = 'quick' or p_max_players is null then g.min_players else least(g.min_players, p_max_players) end,
    fill_bots = coalesce(p_fill_bots, g.fill_bots),
    legs = coalesce(p_legs, g.legs),
    knockout = coalesce(p_knockout, g.knockout),
    bot_level = coalesce(p_bot_level, g.bot_level)
  where id = p_game_id
  returning * into g;
  return g;
end;
$$;

revoke all on function public.update_game_rules(uuid, smallint, boolean, smallint, text, text) from public, anon;
grant execute on function public.update_game_rules(uuid, smallint, boolean, smallint, text, text) to authenticated;

create or replace function public.generate_fixtures(p_game_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
  ids uuid[];
  n integer;
  ga uuid[] := '{}';
  gb uuid[] := '{}';
begin
  select * into g from public.games where id = p_game_id;
  select array_agg(id order by draft_position) into ids from public.clubs where game_id = p_game_id;
  n := cardinality(ids);

  if g.mode = 'league' then
    perform public._round_robin(p_game_id, ids, coalesce(g.legs, 2), 1, 'league', null);
  elsif g.mode = 'quick' then
    perform public._round_robin(p_game_id, ids, 1, 1, 'league', null);
  elsif n <= 5 then
    perform public._round_robin(p_game_id, ids, 1, 1, 'group', 'A');
  else
    -- snake seeding: 1st A, 2nd B, 3rd B, 4th A, 5th A, 6th B, ...
    for i in 1..n loop
      if ((i - 1) % 4) in (0, 3) then ga := ga || ids[i]; else gb := gb || ids[i]; end if;
    end loop;
    perform public._round_robin(p_game_id, ga, 1, 1, 'group', 'A');
    perform public._round_robin(p_game_id, gb, 1, 1, 'group', 'B');
  end if;
end;
$$;

create or replace function public.advance_game(p_game_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  g public.games;
  md integer;
  groups integer;
  s uuid[];
  a uuid[];
  b uuid[];
  w uuid[];
begin
  select * into g from public.games where id = p_game_id for update;
  if g.status <> 'in_season' then return 'pending'; end if;
  if exists (select 1 from public.fixtures where game_id = p_game_id and status <> 'played') then
    return 'pending';
  end if;
  select max(matchday) into md from public.fixtures where game_id = p_game_id;

  -- (tournaments created before this migration have no group stage: they just end)
  if g.mode = 'tournament'
     and exists (select 1 from public.fixtures where game_id = p_game_id and stage = 'group')
     and not exists (select 1 from public.fixtures where game_id = p_game_id and stage in ('semi', 'final')) then
    select count(distinct group_label) into groups from public.fixtures where game_id = p_game_id and stage = 'group';
    if g.knockout = 'final' then
      if groups = 1 then
        select array_agg(club_id order by rank) into s from public.standings(p_game_id, 'A');
        insert into public.fixtures (game_id, matchday, home_club_id, away_club_id, stage) values (p_game_id, md + 1, s[1], s[2], 'final');
      else
        select array_agg(club_id order by rank) into a from public.standings(p_game_id, 'A');
        select array_agg(club_id order by rank) into b from public.standings(p_game_id, 'B');
        insert into public.fixtures (game_id, matchday, home_club_id, away_club_id, stage) values (p_game_id, md + 1, a[1], b[1], 'final');
      end if;
      return 'next_round';
    end if;
    if groups = 1 then
      select array_agg(club_id order by rank) into s from public.standings(p_game_id, 'A');
      insert into public.fixtures (game_id, matchday, home_club_id, away_club_id, stage)
      values (p_game_id, md + 1, s[1], s[4], 'semi'), (p_game_id, md + 1, s[2], s[3], 'semi');
    else
      select array_agg(club_id order by rank) into a from public.standings(p_game_id, 'A');
      select array_agg(club_id order by rank) into b from public.standings(p_game_id, 'B');
      insert into public.fixtures (game_id, matchday, home_club_id, away_club_id, stage)
      values (p_game_id, md + 1, a[1], b[2], 'semi'), (p_game_id, md + 1, b[1], a[2], 'semi');
    end if;
    return 'next_round';
  end if;

  if g.mode = 'tournament'
     and exists (select 1 from public.fixtures where game_id = p_game_id and stage = 'semi')
     and not exists (select 1 from public.fixtures where game_id = p_game_id and stage = 'final') then
    select array_agg(winner_club_id order by id) into w from public.fixtures where game_id = p_game_id and stage = 'semi';
    insert into public.fixtures (game_id, matchday, home_club_id, away_club_id, stage)
    values (p_game_id, md + 1, w[1], w[2], 'final');
    return 'next_round';
  end if;

  update public.games set status = 'finished' where id = p_game_id;
  return 'finished';
end;
$$;

create or replace function public._auto_choice(g public.games, club public.clubs)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  owned integer;
  slots_left integer;
  cap integer;
  reserve integer;
  choice text;
begin
  select count(*) into owned from public.draft_picks where club_id = club.id;
  slots_left := g.squad_size - owned;
  reserve := public._reserve_needed(g.id, slots_left - 1, '');
  cap := least(club.budget_left_m - reserve, greatest(1, (club.budget_left_m * 2) / slots_left));
  -- easy bots spend more carelessly within a smaller share; hard bots draft like a careful human
  if club.is_bot and g.bot_level = 'easy' then cap := greatest(1, (cap * 3) / 4); end if;

  -- Best player within a fair share of the budget that keeps the plan possible:
  -- the group is under its ceiling, and the slots left after this pick still
  -- cover every group that is under its floor. Bots add a little noise so they
  -- do not all draft alike.
  with need as (
    select p.bucket, p.lo, p.hi, coalesce(h.c, 0) as c
    from public._squad_plan(g.squad_size) p
    left join (
      select public._role_bucket(f.roles[1]) as b, count(*)::integer as c
      from public.draft_picks dp join public.footballers f on f.id = dp.footballer_id
      where dp.club_id = club.id
      group by 1
    ) h on h.b = p.bucket
  )
  select f.id into choice
  from public.footballers f
  join need n on n.bucket = public._role_bucket(f.roles[1])
  where f.active
    and not exists (select 1 from public.draft_picks dp where dp.game_id = g.id and dp.footballer_id = f.id)
    and f.price_m <= cap
    and n.c < n.hi
    and (select coalesce(sum(greatest(0, x.lo - x.c)), 0) from need x)
        - (case when n.c < n.lo then 1 else 0 end) <= slots_left - 1
  order by case
    when not club.is_bot or g.bot_level = 'hard' then f.price_m
    when g.bot_level = 'easy' then f.price_m * (0.3 + random() * 1.4)
    else f.price_m * (0.8 + random() * 0.4) end desc, f.id
  limit 1;

  -- Nothing fits the plan within the fair share (or a bot took over a squad
  -- that is already lopsided): fill a missing group first, then go cheap.
  if choice is null then
    with need as (
      select p.bucket, p.lo, p.hi, coalesce(h.c, 0) as c
      from public._squad_plan(g.squad_size) p
      left join (
        select public._role_bucket(f.roles[1]) as b, count(*)::integer as c
        from public.draft_picks dp join public.footballers f on f.id = dp.footballer_id
        where dp.club_id = club.id
        group by 1
      ) h on h.b = p.bucket
    )
    select f.id into choice
    from public.footballers f
    join need n on n.bucket = public._role_bucket(f.roles[1])
    where f.active
      and not exists (select 1 from public.draft_picks dp where dp.game_id = g.id and dp.footballer_id = f.id)
      and f.price_m <= greatest(cap, club.budget_left_m - reserve)
    order by (n.c < n.lo) desc, (n.c < n.hi) desc, f.price_m desc, f.id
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
