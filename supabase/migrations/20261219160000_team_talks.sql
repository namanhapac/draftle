-- Half-time team talks: a game rule the host can switch off in the lobby.
alter table public.games add column team_talks boolean not null default true;

create function public.set_team_talks(p_game_id uuid, p_on boolean)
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
  update public.games set team_talks = coalesce(p_on, g.team_talks) where id = p_game_id returning * into g;
  return g;
end;
$$;

revoke all on function public.set_team_talks(uuid, boolean) from public, anon;
grant execute on function public.set_team_talks(uuid, boolean) to authenticated;
