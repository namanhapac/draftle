-- Pick timer chosen when creating a game, and a preview of a game by its lobby
-- code so the join screen can show what you are joining before you join.

drop function public.create_game(text, public.game_mode, text, text, text, text, text, smallint, integer, smallint);

create function public.create_game(
  p_name text,
  p_mode public.game_mode,
  p_club_name text,
  p_club_short text,
  p_primary_color text default '#1D3557',
  p_secondary_color text default '#F6EEDC',
  p_home_ground text default null,
  p_min_players smallint default 4,
  p_budget_m integer default 200,
  p_squad_size smallint default 18,
  p_pick_seconds smallint default 45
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
  if uid is null then
    raise exception 'sign in to create a game' using errcode = '28000';
  end if;

  insert into public.games (name, mode, host_id, lobby_code, min_players, max_players, budget_m, squad_size, pick_seconds)
  values (p_name, p_mode, uid, public.new_lobby_code(), p_min_players, greatest(p_min_players, 8), p_budget_m, p_squad_size, p_pick_seconds)
  returning * into g;

  insert into public.clubs (game_id, owner_id, name, short_code, primary_color, secondary_color, home_ground, budget_left_m)
  values (g.id, uid, p_club_name, upper(p_club_short), p_primary_color, p_secondary_color, p_home_ground, g.budget_m);

  return g;
end;
$$;

-- What the join screen shows for a code. Only lobby details, no squads.
create function public.game_preview(p_lobby_code text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', g.name, 'mode', g.mode, 'status', g.status, 'budget_m', g.budget_m, 'squad_size', g.squad_size,
    'draft_type', g.draft_type, 'pick_seconds', g.pick_seconds, 'min_players', g.min_players, 'max_players', g.max_players,
    'clubs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', c.name, 'short_code', c.short_code, 'primary_color', c.primary_color, 'secondary_color', c.secondary_color,
        'manager', p.display_name, 'host', c.owner_id = g.host_id) order by c.created_at)
      from public.clubs c left join public.profiles p on p.id = c.owner_id
      where c.game_id = g.id), '[]'::jsonb))
  from public.games g
  where g.lobby_code = upper(trim(p_lobby_code));
$$;

revoke all on function public.create_game(text, public.game_mode, text, text, text, text, text, smallint, integer, smallint, smallint) from public, anon;
revoke all on function public.game_preview(text) from public, anon;
grant execute on function public.create_game(text, public.game_mode, text, text, text, text, text, smallint, integer, smallint, smallint) to authenticated;
grant execute on function public.game_preview(text) to authenticated;
