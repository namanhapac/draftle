-- Full API-Football player data: one service-role-only function that applies
-- partial updates (form, season stats, Europe split, past club spells, API ids).
-- A field left out of a row keeps its current value. Past spells from the API
-- are stored with team 'AF:<id>' and replace earlier 'AF:' spells; the snapshot's
-- current club and national team spells are kept.

alter table public.import_runs add column if not exists detail jsonb;

create or replace function public.apply_player_data(rows jsonb)
returns integer
language sql
security definer
set search_path = ''
as $$
  with r as (
    select x.id, x.form, x.stats, x.splits, x.history, x.src
    from jsonb_to_recordset(rows) as x(id text, form numeric, stats jsonb, splits jsonb, history jsonb, src jsonb)
  ), u as (
    update public.footballers f
    set form = coalesce(greatest(-3, least(3, round(r.form, 1))), f.form),
        season_stats = case when r.stats is null then f.season_stats
                            else coalesce(f.season_stats, '{}'::jsonb) || r.stats end,
        splits = case when r.splits is null then f.splits else coalesce(f.splits, '{}'::jsonb) || r.splits end,
        spells = case when r.history is null then f.spells
                      else coalesce((select jsonb_agg(s) from jsonb_array_elements(f.spells) s where s->>'team' not like 'AF:%'), '[]'::jsonb) || r.history end,
        source_ids = f.source_ids || coalesce(r.src, '{}'::jsonb),
        ratings_updated_at = now()
    from r
    where f.id = r.id
    returning 1
  )
  select count(*)::integer from u;
$$;

revoke all on function public.apply_player_data(jsonb) from public, anon, authenticated;
grant execute on function public.apply_player_data(jsonb) to service_role;
