-- Game room redesign: the host sets the format and rules in the lobby, after
-- the game exists, instead of on a separate setup page before it.
create or replace function public.update_game_settings(
  p_game_id uuid,
  p_name text,
  p_mode public.game_mode,
  p_budget_m integer,
  p_squad_size smallint,
  p_pick_seconds smallint
)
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
    raise exception 'only the host can change the settings' using errcode = '42501';
  end if;
  if g.status <> 'lobby' then
    raise exception 'the draft has already started';
  end if;

  update public.games set
    name = coalesce(nullif(trim(p_name), ''), g.name),
    mode = coalesce(p_mode, g.mode),
    budget_m = coalesce(p_budget_m, g.budget_m),
    squad_size = coalesce(p_squad_size, g.squad_size),
    pick_seconds = coalesce(p_pick_seconds, g.pick_seconds)
  where id = p_game_id
  returning * into g;

  -- nobody has picked yet, so every club starts on the new budget
  update public.clubs set budget_left_m = g.budget_m where game_id = p_game_id;
  return g;
end;
$$;

revoke all on function public.update_game_settings(uuid, text, public.game_mode, integer, smallint, smallint) from public, anon;
grant execute on function public.update_game_settings(uuid, text, public.game_mode, integer, smallint, smallint) to authenticated;
