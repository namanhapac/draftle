-- Dare a friend: a shared first match can be played against. The friend drafts
-- from the same cards and meets the saved team.
alter table public.first_runs add column dare_of uuid references public.first_runs (id) on delete set null;
create index first_runs_dare_idx on public.first_runs (dare_of) where dare_of is not null;

-- one more step to count: opening a dare
alter table public.first_steps drop constraint first_steps_step_check;
alter table public.first_steps add constraint first_steps_step_check
  check (step in ('landed', 'dared', 'picked', 'drafted', 'kicked_off', 'finished', 'rematch', 'shared', 'keep', 'kept'));

-- Same as before, but the two sides may have players in common.
create or replace function public.claim_first_run(p_run uuid, p_user uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.first_runs;
  g uuid;
  club_ids uuid[] := array[]::uuid[];
  cid uuid;
  c jsonb;
  f uuid;
  m jsonb;
  side int;
begin
  select * into r from public.first_runs where id = p_run for update;
  if not found then raise exception 'That club is gone'; end if;
  if r.owner_id is not null then
    if r.owner_id <> p_user then raise exception 'Someone else kept that club'; end if;
    return r.game_id;
  end if;
  if r.match is null then raise exception 'That club is gone'; end if;
  m := r.match;

  insert into public.games (name, mode, status, host_id, lobby_code, min_players, max_players, budget_m, squad_size, pick_no, legs, started_at)
  values (left((m #>> '{clubs,0,name}') || ' v ' || (m #>> '{clubs,1,name}'), 60), 'quick', 'finished', p_user, public.new_lobby_code(), 2, 2,
          (m ->> 'budget')::int, 11, 22, 1, r.created_at)
  returning id into g;

  for side in 0..1 loop
    c := m -> 'clubs' -> side;
    insert into public.clubs (game_id, owner_id, is_bot, name, short_code, primary_color, secondary_color, home_ground, nickname, founded, club_look,
                              manager_name, manager_look, draft_position, budget_left_m, formation, starting_xi)
    values (g, case when side = 0 then p_user end, side = 1, c ->> 'name', c ->> 'short', c ->> 'primary', c ->> 'secondary', c ->> 'ground', c ->> 'nick',
            (c ->> 'est')::smallint, nullif(c -> 'look', 'null'::jsonb), c ->> 'manager', nullif(c -> 'managerLook', 'null'::jsonb), side, (c ->> 'left')::int, m ->> 'formation',
            array(select jsonb_array_elements_text(c -> 'xi')))
    returning id into cid;
    club_ids := club_ids || cid;
    insert into public.draft_picks (game_id, club_id, footballer_id, pick_no, price_m)
    select g, cid, p.value ->> 'id', (p.ordinality - 1)::int * 2 + side, (p.value ->> 'price')::int
    from jsonb_array_elements(c -> 'picks') with ordinality p
    on conflict (game_id, footballer_id) do nothing; -- a dare: both sides took him, and a game lists a player once
  end loop;

  insert into public.fixtures (game_id, matchday, home_club_id, away_club_id, status, home_score, away_score, played_at, winner_club_id)
  values (g, 1, club_ids[1], club_ids[2], 'played', (m #>> '{score,0}')::smallint, (m #>> '{score,1}')::smallint, r.created_at,
          case sign((m #>> '{score,0}')::int - (m #>> '{score,1}')::int) when 1 then club_ids[1] when -1 then club_ids[2] end)
  returning id into f;
  insert into public.matches (fixture_id, game_id, seed, engine_version, home_sheet, away_sheet, home_score, away_score, events, stats, player_lines)
  values (f, g, (m ->> 'seed')::bigint, m ->> 'engine', m #> '{sheets,0}', m #> '{sheets,1}', (m #>> '{score,0}')::smallint, (m #>> '{score,1}')::smallint,
          m -> 'events', m -> 'stats', m -> 'lines');

  update public.first_runs set owner_id = p_user, game_id = g, match = null, asker = null where id = p_run;
  return g;
end;
$$;
