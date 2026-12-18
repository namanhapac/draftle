-- Leave a game.
--
-- * In the lobby your club is removed. If you were the host, the next manager
--   who joined becomes host. If only bots would be left, the lobby is removed.
-- * After the draft has started your club stays in the game and a bot takes it
--   over (picks, fixtures and results are kept). Host passes on the same way.
-- Either way the game drops off your My games list.

create function public.leave_game(p_game_id uuid)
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
        manager_name = 'Bot ' || (bots + 1),
        manager_look = '{"layers": ["body-track-3", "head-4", "beard-full-0", "hair-buzz-0", "extra-headset"], "bg": 3}'::jsonb
    where id = mine.id;
  end if;

  if g.host_id = uid and next_host is not null then
    update public.games set host_id = next_host where id = g.id;
  end if;
end;
$$;

revoke execute on function public.leave_game(uuid) from public, anon;
grant execute on function public.leave_game(uuid) to authenticated;
