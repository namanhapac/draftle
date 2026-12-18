-- Smarter automatic picks.
--
-- * Squad plan: an automatic pick (bots, and humans whose clock ran out) now
--   keeps the squad shaped like a real one. Each position group has a floor
--   (enough for a 4-3-3 starting XI, plus a second keeper in squads of 16+)
--   and a ceiling (no more five-keeper squads). Stars can still go early: a
--   player is allowed as long as the slots left can still cover every floor.
-- * Bots on the clock get a short 5 second deadline, so even if no draft room
--   fires bot_pick the shared auto_pick fallback takes over quickly.

-- Position group of a role, as used by the squad plan.
create function public._role_bucket(p_role text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_role = 'GK' then 'GK'
    when p_role = 'CB' then 'CB'
    when p_role in ('LB', 'LWB') then 'LB'
    when p_role in ('RB', 'RWB') then 'RB'
    when p_role in ('DM', 'CM', 'AM', 'CDM', 'CAM') then 'MID'
    when p_role in ('LW', 'RW', 'LM', 'RM') then 'WING'
    else 'ST'
  end;
$$;

-- Floor and ceiling per position group for a squad of p_size players.
create function public._squad_plan(p_size integer)
returns table (bucket text, lo integer, hi integer)
language sql
immutable
set search_path = ''
as $$
  values
    ('GK',   case when p_size >= 16 then 2 else 1 end, case when p_size >= 24 then 3 when p_size >= 14 then 2 else 1 end),
    ('CB',   case when p_size >= 16 then 3 else 2 end, greatest(3, ceil(p_size * 0.25)::integer)),
    ('LB',   1, greatest(1, p_size / 9)),
    ('RB',   1, greatest(1, p_size / 9)),
    ('MID',  3, greatest(4, ceil(p_size * 0.35)::integer)),
    ('WING', 2, greatest(3, ceil(p_size * 0.2)::integer)),
    ('ST',   1, greatest(2, ceil(p_size * 0.15)::integer));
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
  order by case when club.is_bot then f.price_m * (0.8 + random() * 0.4) else f.price_m end desc, f.id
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

revoke all on function public._role_bucket(text) from public, anon, authenticated;
revoke all on function public._squad_plan(integer) from public, anon, authenticated;
revoke all on function public._auto_choice(public.games, public.clubs) from public, anon, authenticated;

-- A bot on the clock gets 5 seconds, whoever set the deadline (start_draft or
-- the previous pick).
create function public._bot_pick_deadline()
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
      new.pick_deadline := least(new.pick_deadline, now() + interval '5 seconds');
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public._bot_pick_deadline() from public, anon, authenticated;

create trigger games_bot_pick_deadline
  before update of pick_deadline on public.games
  for each row execute function public._bot_pick_deadline();
