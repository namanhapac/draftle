-- Play again after a league or tournament: the same clubs and rules, and a new draft.
-- The first manager to ask hosts the new lobby, with the bots already in it. The others
-- join it from the finished game. Quick games keep their rematch as it was.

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
    region, legs, knockout, fill_bots, bot_level, team_talks, test_engine, rematch_of)
  values (left(base, 44) || word || case when nth > 1 then ' ' || nth else '' end,
    g.mode, uid, public.new_lobby_code(), g.min_players, g.max_players, g.budget_m, g.squad_size, g.pick_seconds,
    g.region, g.legs, g.knockout, g.fill_bots, g.bot_level, g.team_talks, g.test_engine, g.id)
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

-- Finished games of yours whose next one is waiting in its lobby, with a seat for you.
create or replace function public.open_rematches()
returns setof uuid
language sql stable security definer set search_path = '' as $$
  select g.id
  from public.clubs me
  join public.games g on g.id = me.game_id and g.status = 'finished'
  join public.games r on r.id = g.rematch_id and r.status = 'lobby'
  where me.owner_id = (select auth.uid())
    and not exists (select 1 from public.clubs c where c.game_id = r.id and c.owner_id = me.owner_id)
    and (select count(*) from public.clubs c where c.game_id = r.id) < r.max_players;
$$;

revoke all on function public.open_rematches() from public, anon;
grant execute on function public.open_rematches() to authenticated;
