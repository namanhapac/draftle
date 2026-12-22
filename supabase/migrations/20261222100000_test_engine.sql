-- Staff switch for the next match engine. A game marked test_engine plays its
-- matches on the engine being tested, and only while every manager in it is
-- staff (the server checks that at each kick-off). Everyone else stays on the
-- live engine.
alter table public.games add column test_engine boolean not null default false;

-- The engine a live match kicked off on, kept for the whole match (null: the live one).
alter table public.live_matches add column engine_version text;

create function public.set_test_engine(p_game_id uuid, p_on boolean)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
begin
  if not public.is_staff() then
    raise exception 'staff only' using errcode = '42501';
  end if;
  select * into g from public.games where id = p_game_id for update;
  if not found or g.host_id is distinct from uid then
    raise exception 'only the host can change this' using errcode = '42501';
  end if;
  if g.status <> 'lobby' then
    raise exception 'the draft has already started';
  end if;
  update public.games set test_engine = coalesce(p_on, g.test_engine) where id = p_game_id returning * into g;
  return g;
end;
$$;

revoke all on function public.set_test_engine(uuid, boolean) from public, anon;
grant execute on function public.set_test_engine(uuid, boolean) to authenticated;
