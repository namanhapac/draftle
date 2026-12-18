-- Live form from the nightly import (API-Football season stats).
-- Adds the season stats the form is computed from, and one service-role-only
-- function that writes form + stats for many players in a single call.

alter table public.footballers
  add column if not exists season_stats jsonb; -- {season, league, apps, minutes, rating, goals, assists, updated}

create or replace function public.apply_form(rows jsonb)
returns integer
language sql
security definer
set search_path = ''
as $$
  with r as (
    select x.id, x.form, x.stats, x.apif
    from jsonb_to_recordset(rows) as x(id text, form numeric, stats jsonb, apif bigint)
  ), u as (
    update public.footballers f
    set form = greatest(-3, least(3, round(r.form, 1))),
        season_stats = r.stats,
        source_ids = f.source_ids || jsonb_build_object('apif', r.apif),
        ratings_updated_at = now()
    from r
    where f.id = r.id
    returning 1
  )
  select count(*)::integer from u;
$$;

revoke all on function public.apply_form(jsonb) from public, anon, authenticated;
grant execute on function public.apply_form(jsonb) to service_role;
