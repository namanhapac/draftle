-- A quick game between two people is cancelled when neither of them presses Ready in time.
-- games.cancel_at holds that time: set when the draft ends, cleared while either manager is
-- ready, set again when neither is. Nothing is deleted, the game only changes status.
-- Games drafted before this have no cancel_at and are left alone.
alter type public.game_status add value if not exists 'cancelled';

alter table public.games add column if not exists cancel_at timestamptz;
create index if not exists games_cancel_at_idx on public.games (cancel_at) where cancel_at is not null;

-- How long the two managers get.
create or replace function public._ready_window()
returns interval language sql immutable set search_path = '' as $$ select interval '10 minutes' $$;

-- Two people, no bot.
create or replace function public._is_human_1v1(p_game_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select count(*) = 2 and bool_and(owner_id is not null and not is_bot)
  from public.clubs where game_id = p_game_id;
$$;

create or replace function public._set_cancel_at()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.mode = 'quick' and public._is_human_1v1(new.id) then
    new.cancel_at := now() + public._ready_window();
  end if;
  return new;
end;
$$;
create trigger games_set_cancel_at before update of status on public.games
  for each row when (old.status = 'drafting' and new.status = 'in_season')
  execute function public._set_cancel_at();

create or replace function public._ready_changes_cancel_at()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.phase <> 'pregame' or new.home_ready or new.away_ready then
    update public.games set cancel_at = null where id = new.game_id and cancel_at is not null;
  elsif tg_op = 'UPDATE' and (old.home_ready or old.away_ready) then
    update public.games set cancel_at = now() + public._ready_window()
    where id = new.game_id and mode = 'quick' and status = 'in_season' and public._is_human_1v1(id);
  end if;
  return null;
end;
$$;
create trigger live_matches_cancel_at after insert or update of home_ready, away_ready, phase on public.live_matches
  for each row execute function public._ready_changes_cancel_at();

create or replace function public._cancel_unstarted()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  n integer := 0;
begin
  for g in select * from public.games where cancel_at <= now() for update skip locked loop
    -- someone left since (a bot plays for them), or the match has begun: nothing to cancel
    if g.status = 'in_season' and public._is_human_1v1(g.id)
       and not exists (select 1 from public.fixtures where game_id = g.id and status <> 'scheduled')
       and not exists (select 1 from public.live_matches where game_id = g.id and (home_ready or away_ready)) then
      update public.games set status = 'cancelled', cancel_at = null where id = g.id;
      n := n + 1;
    else
      update public.games set cancel_at = null where id = g.id;
    end if;
  end loop;
  return n;
end;
$$;

revoke all on function public._ready_window() from public, anon, authenticated;
revoke all on function public._is_human_1v1(uuid) from public, anon, authenticated;
revoke all on function public._set_cancel_at() from public, anon, authenticated;
revoke all on function public._ready_changes_cancel_at() from public, anon, authenticated;
revoke all on function public._cancel_unstarted() from public, anon, authenticated;

select cron.schedule('cancel-unstarted', '10 seconds', 'select public._cancel_unstarted()');
