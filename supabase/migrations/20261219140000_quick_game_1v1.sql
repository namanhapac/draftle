-- Quick game is a 1v1: exactly two managers (a friend or a bot), one match.
-- Seats follow the format, whichever way the game was created or changed.

create or replace function public._format_seats()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  n integer;
begin
  if tg_op = 'INSERT' then
    if new.mode = 'quick' then new.min_players := 2; new.max_players := 2; end if;
    return new;
  end if;
  if new.mode is not distinct from old.mode then return new; end if;
  if new.mode = 'quick' then
    select count(*) into n from public.clubs where game_id = new.id;
    if n > 2 then
      raise exception 'Quick game is 1v1. Remove managers or bots until two are left.';
    end if;
    new.min_players := 2; new.max_players := 2;
  elsif old.mode = 'quick' then
    new.min_players := 4; new.max_players := 8;
  end if;
  return new;
end;
$$;

drop trigger if exists games_format_seats on public.games;
create trigger games_format_seats
before insert or update of mode on public.games
for each row execute function public._format_seats();

-- quick lobbies that are still open become 1v1 too (they have at most 2 clubs)
update public.games g set min_players = 2, max_players = 2
where g.mode = 'quick' and g.status = 'lobby'
  and (select count(*) from public.clubs c where c.game_id = g.id) <= 2;
