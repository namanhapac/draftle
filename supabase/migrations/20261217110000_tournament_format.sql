-- Tournament format: group stage, then semi-finals and a final.
--
--   4-5 clubs: one group (everyone plays everyone once), top 4 to the semis
--   6-8 clubs: two groups seeded by draft order, top 2 of each to the semis
--              (A1 v B2, B1 v A2)
--   Knockout draws go to penalties (decided by the match runner).
--
-- League (double round robin) and Quick game (single round robin) are unchanged.
-- advance_game() runs after every played fixture and creates the next round,
-- or ends the game when nothing is left.

alter table public.fixtures
  add column stage text not null default 'league' check (stage in ('league', 'group', 'semi', 'final')),
  add column group_label text,
  add column home_pens smallint,
  add column away_pens smallint,
  add column winner_club_id uuid references public.clubs (id) on delete set null;

alter table public.matches
  add column home_pens smallint,
  add column away_pens smallint;

grant select (stage, group_label, home_pens, away_pens, winner_club_id) on public.fixtures to authenticated;
grant select (home_pens, away_pens) on public.matches to authenticated;

-- Round robin among p_ids (circle method). Matchdays start at p_first_md.
create function public._round_robin(p_game_id uuid, p_ids uuid[], p_legs integer, p_first_md integer, p_stage text, p_group text)
returns integer -- number of matchdays used
language plpgsql
security definer
set search_path = ''
as $$
declare
  ids uuid[] := p_ids;
  n integer := cardinality(p_ids);
  rounds integer;
  rot uuid[];
  a uuid;
  b uuid;
begin
  if n % 2 = 1 then
    ids := ids || null::uuid; -- bye
    n := n + 1;
  end if;
  rounds := n - 1;
  for leg in 0..p_legs - 1 loop
    rot := ids;
    for r in 0..rounds - 1 loop
      for i in 1..n / 2 loop
        a := rot[i];
        b := rot[n + 1 - i];
        if a is not null and b is not null then
          if (r + leg + i) % 2 = 0 then
            insert into public.fixtures (game_id, matchday, home_club_id, away_club_id, stage, group_label)
            values (p_game_id, p_first_md + leg * rounds + r, a, b, p_stage, p_group);
          else
            insert into public.fixtures (game_id, matchday, home_club_id, away_club_id, stage, group_label)
            values (p_game_id, p_first_md + leg * rounds + r, b, a, p_stage, p_group);
          end if;
        end if;
      end loop;
      rot := array[rot[1]] || rot[n:n] || rot[2:n - 1];
    end loop;
  end loop;
  return p_legs * rounds;
end;
$$;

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
    perform public._round_robin(p_game_id, ids, 2, 1, 'league', null);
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

-- Table for one group (or the whole league): points, goal difference, goals.
create function public.standings(p_game_id uuid, p_group text default null)
returns table (club_id uuid, played integer, won integer, drawn integer, lost integer, gf integer, ga integer, gd integer, points integer, rank integer)
language sql
stable
set search_path = ''
as $$
  -- security invoker: RLS limits it to games the caller is in
  with rows as (
    select f.home_club_id as club, f.home_score as s, f.away_score as c from public.fixtures f
    where f.game_id = p_game_id and f.status = 'played' and f.stage in ('league', 'group')
      and (p_group is null or f.group_label = p_group)
    union all
    select f.away_club_id, f.away_score, f.home_score from public.fixtures f
    where f.game_id = p_game_id and f.status = 'played' and f.stage in ('league', 'group')
      and (p_group is null or f.group_label = p_group)
  ),
  members as (
    select distinct c.id, c.draft_position from public.clubs c
    where c.game_id = p_game_id
      and (p_group is null or exists (
        select 1 from public.fixtures f where f.game_id = p_game_id and f.group_label = p_group
          and c.id in (f.home_club_id, f.away_club_id)))
  ),
  t as (
    select m.id as club_id, m.draft_position,
      count(r.club)::int as played,
      count(*) filter (where r.s > r.c)::int as won,
      count(*) filter (where r.s = r.c)::int as drawn,
      count(*) filter (where r.s < r.c)::int as lost,
      coalesce(sum(r.s), 0)::int as gf,
      coalesce(sum(r.c), 0)::int as ga
    from members m left join rows r on r.club = m.id
    group by m.id, m.draft_position
  )
  select club_id, played, won, drawn, lost, gf, ga, gf - ga, won * 3 + drawn,
    (row_number() over (order by won * 3 + drawn desc, gf - ga desc, gf desc, draft_position))::int
  from t;
$$;

-- Called by the match runner after each fixture. Returns 'pending', 'next_round' or 'finished'.
create function public.advance_game(p_game_id uuid)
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

revoke all on function public._round_robin(uuid, uuid[], integer, integer, text, text) from public, anon, authenticated;
revoke all on function public.advance_game(uuid) from public, anon, authenticated;
revoke all on function public.standings(uuid, text) from public, anon;
grant execute on function public.advance_game(uuid) to service_role;
grant execute on function public.standings(uuid, text) to authenticated, service_role;
