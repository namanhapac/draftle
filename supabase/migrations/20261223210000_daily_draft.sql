-- The daily draft: everyone gets the same cards, one try each. A try is a first
-- match that belongs to its player from the start and carries the day (UTC).
alter table public.first_runs add column daily_on date;
create unique index first_runs_daily_key on public.first_runs (daily_on, owner_id) where daily_on is not null;

-- The day's table: goal difference, then goals; level players share a place.
-- The first 50, and always yourself.
create function public.daily_table(p_day date)
returns table (place bigint, players bigint, me boolean, manager text, manager_look jsonb, code text, card jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with day as (
    select r.owner_id, r.code, r.card, r.created_at,
      rank() over (order by (r.card #>> '{score,0}')::int - (r.card #>> '{score,1}')::int desc, (r.card #>> '{score,0}')::int desc) as place,
      row_number() over (order by (r.card #>> '{score,0}')::int - (r.card #>> '{score,1}')::int desc, (r.card #>> '{score,0}')::int desc, r.created_at) as line,
      count(*) over () as players
    from public.first_runs r
    where r.daily_on = p_day and r.owner_id is not null
  )
  select d.place, d.players, d.owner_id = (select auth.uid()), p.display_name, p.manager_look, d.code, d.card
  from day d
  left join public.profiles p on p.id = d.owner_id
  where d.line <= 50 or d.owner_id = (select auth.uid())
  order by d.line;
$$;
revoke all on function public.daily_table(date) from public, anon;
grant execute on function public.daily_table(date) to authenticated;
