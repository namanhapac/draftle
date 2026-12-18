-- The new game screen shows its lobby code before the game exists, so friends
-- can start joining while the host is still choosing settings. The code is
-- reserved for the host, then create_game uses it. A join preview of a
-- reserved code says the game is still being set up.

create table public.lobby_reservations (
  code text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index lobby_reservations_user_idx on public.lobby_reservations (user_id);
alter table public.lobby_reservations enable row level security; -- no policies: functions only
grant all on public.lobby_reservations to service_role;

-- Codes must not clash with games or live reservations.
create or replace function public.new_lobby_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no 0/O/1/I
  v_code text;
begin
  loop
    v_code := 'DRFT-';
    for i in 1..3 loop
      v_code := v_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.games g where g.lobby_code = v_code)
      and not exists (select 1 from public.lobby_reservations r where r.code = v_code and r.created_at > now() - interval '1 day');
  end loop;
  return v_code;
end;
$$;

-- Reserve (or reuse) a code for the caller's next game.
create function public.reserve_lobby_code()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  c text;
begin
  if uid is null then
    raise exception 'sign in first' using errcode = '28000';
  end if;
  delete from public.lobby_reservations where created_at < now() - interval '1 day';
  select code into c from public.lobby_reservations where user_id = uid order by created_at desc limit 1;
  if c is not null then
    update public.lobby_reservations set created_at = now() where code = c;
    return c;
  end if;
  c := public.new_lobby_code();
  insert into public.lobby_reservations (code, user_id) values (c, uid);
  return c;
end;
$$;

drop function public.create_game(text, public.game_mode, text, text, text, text, text, smallint, integer, smallint, smallint, smallint);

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
  p_pick_seconds smallint default 45,
  p_bots smallint default 0,
  p_lobby_code text default null
)
returns public.games
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  g public.games;
  prof public.profiles;
  v_code text;
begin
  if uid is null then
    raise exception 'sign in to create a game' using errcode = '28000';
  end if;
  if p_bots < 0 or p_bots > 19 then
    raise exception 'too many bots';
  end if;
  select * into prof from public.profiles where id = uid;

  -- use the code reserved for this host, if it is still theirs
  delete from public.lobby_reservations where code = upper(trim(p_lobby_code)) and user_id = uid
  returning lobby_reservations.code into v_code;
  if v_code is null or exists (select 1 from public.games where lobby_code = v_code) then
    v_code := public.new_lobby_code();
  end if;

  insert into public.games (name, mode, host_id, lobby_code, min_players, max_players, budget_m, squad_size, pick_seconds)
  values (p_name, p_mode, uid, v_code, p_min_players, greatest(p_min_players, 8, p_bots + 1), p_budget_m, p_squad_size, p_pick_seconds)
  returning * into g;

  insert into public.clubs (game_id, owner_id, name, short_code, primary_color, secondary_color, home_ground, budget_left_m, philosophy)
  values (g.id, uid, p_club_name, upper(p_club_short), p_primary_color, p_secondary_color, p_home_ground, g.budget_m, prof.philosophy);

  for i in 1..p_bots loop
    perform public._add_bot(g.id);
  end loop;

  return g;
end;
$$;

-- Join preview: a reserved code that has no game yet is "pending".
create or replace function public.game_preview(p_lobby_code text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object(
      'name', g.name, 'mode', g.mode, 'status', g.status, 'budget_m', g.budget_m, 'squad_size', g.squad_size,
      'draft_type', g.draft_type, 'pick_seconds', g.pick_seconds, 'min_players', g.min_players, 'max_players', g.max_players,
      'clubs', coalesce((
        select jsonb_agg(jsonb_build_object(
          'name', c.name, 'short_code', c.short_code, 'primary_color', c.primary_color, 'secondary_color', c.secondary_color,
          'manager', coalesce(p.display_name, c.manager_name), 'bot', c.is_bot,
          'look', coalesce(p.manager_look, c.manager_look), 'host', coalesce(c.owner_id = g.host_id, false)) order by c.created_at)
        from public.clubs c left join public.profiles p on p.id = c.owner_id
        where c.game_id = g.id), '[]'::jsonb))
     from public.games g where g.lobby_code = upper(trim(p_lobby_code))),
    (select jsonb_build_object('pending', true, 'host', p.display_name)
     from public.lobby_reservations r left join public.profiles p on p.id = r.user_id
     where r.code = upper(trim(p_lobby_code)) and r.created_at > now() - interval '1 day')
  );
$$;

revoke all on function public.reserve_lobby_code() from public, anon;
revoke all on function public.create_game(text, public.game_mode, text, text, text, text, text, smallint, integer, smallint, smallint, smallint, text) from public, anon;
grant execute on function public.reserve_lobby_code() to authenticated;
grant execute on function public.create_game(text, public.game_mode, text, text, text, text, text, smallint, integer, smallint, smallint, smallint, text) to authenticated;
grant execute on all functions in schema public to service_role;
