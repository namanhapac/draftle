-- Join game: public lobbies anyone can find and join, quick match, 4-character
-- lobby codes, and an online count only staff (system admins) can see.

-- ---------------------------------------------------------------------------
-- Public lobbies
-- ---------------------------------------------------------------------------

alter table public.games
  add column is_public boolean not null default false,
  add column region text check (region in ('asia', 'eu', 'na', 'other'));

create index games_public_idx on public.games (created_at desc) where is_public;

-- The host makes the lobby public (listed under Open lobbies) or private (code only).
create function public.set_lobby_public(p_game_id uuid, p_public boolean, p_region text default null)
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
  update public.games set
    is_public = coalesce(p_public, g.is_public),
    region = case when p_region in ('asia', 'eu', 'na', 'other') then p_region else g.region end
  where id = p_game_id
  returning * into g;
  return g;
end;
$$;

-- Open lobbies: public games still in the lobby, or drafting, from the last
-- week. Only what the list needs; the code is included because a public lobby
-- is joined with it.
create function public.list_open_lobbies()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', g.id, 'name', g.name, 'mode', g.mode, 'status', g.status, 'lobby_code', g.lobby_code,
      'budget_m', g.budget_m, 'squad_size', g.squad_size, 'pick_seconds', g.pick_seconds,
      'min_players', g.min_players, 'max_players', g.max_players, 'region', g.region, 'created_at', g.created_at,
      'host', hp.display_name, 'host_look', hp.manager_look,
      'mine', exists (select 1 from public.clubs m where m.game_id = g.id and m.owner_id = (select auth.uid())),
      'clubs', coalesce((
        select jsonb_agg(jsonb_build_object(
          'manager', coalesce(p.display_name, c.manager_name), 'bot', c.is_bot,
          'look', coalesce(p.manager_look, c.manager_look), 'host', coalesce(c.owner_id = g.host_id, false)) order by c.created_at)
        from public.clubs c left join public.profiles p on p.id = c.owner_id
        where c.game_id = g.id), '[]'::jsonb)
    ) as x
    from public.games g
    left join public.profiles hp on hp.id = g.host_id
    where g.is_public
      and g.status in ('lobby', 'drafting')
      and g.created_at > now() - interval '7 days'
    order by g.created_at desc
    limit 100
  ) s;
$$;

revoke all on function public.set_lobby_public(uuid, boolean, text) from public, anon;
revoke all on function public.list_open_lobbies() from public, anon;
grant execute on function public.set_lobby_public(uuid, boolean, text) to authenticated;
grant execute on function public.list_open_lobbies() to authenticated;

-- ---------------------------------------------------------------------------
-- Lobby codes: DRFT- plus 4 characters from now on (3-character codes keep working)
-- ---------------------------------------------------------------------------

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
    for i in 1..4 loop
      v_code := v_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.games g where g.lobby_code = v_code)
      and not exists (select 1 from public.lobby_reservations r where r.code = v_code and r.created_at > now() - interval '1 day');
  end loop;
  return v_code;
end;
$$;

-- ---------------------------------------------------------------------------
-- Online count, staff only. Presence lives in its own table (no policies:
-- functions only), so nobody can read when other people were last on.
-- ---------------------------------------------------------------------------

create table public.presence (
  user_id uuid primary key references auth.users (id) on delete cascade,
  seen_at timestamptz not null default now()
);
create index presence_seen_idx on public.presence (seen_at desc);
alter table public.presence enable row level security;
grant all on public.presence to service_role;

create function public.touch_presence()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into public.presence (user_id, seen_at)
  select (select auth.uid()), now()
  where (select auth.uid()) is not null
  on conflict (user_id) do update set seen_at = excluded.seen_at
  where public.presence.seen_at < now() - interval '45 seconds';
$$;

create function public.admin_online_count()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'staff only' using errcode = '42501';
  end if;
  return (select count(*)::integer from public.presence where seen_at > now() - interval '3 minutes');
end;
$$;

revoke all on function public.touch_presence() from public, anon;
revoke all on function public.admin_online_count() from public, anon;
grant execute on function public.touch_presence() to authenticated;
grant execute on function public.admin_online_count() to authenticated;
