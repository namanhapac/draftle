-- Form from stored season stats, computed in the database over the whole pool.
-- Each player's score blends his season average rating with his last few match
-- ratings (recent counts more), each shrunk toward his line's average when the
-- sample is small. Form is then how many standard deviations he sits above or
-- below the average for his line (GK / DEF / MID / ATT, from his natural role),
-- across all five leagues, clamped to -3..+3. About 2 in 3 players land
-- within +-1, and +-3 is rare.

create or replace function public.recompute_form()
returns integer
language sql
security definer
set search_path = ''
as $$
  with base as (
    select f.id,
      case when f.roles[1] = 'GK' then 'GK'
           when f.roles[1] in ('LB', 'CB', 'RB') then 'DEF'
           when f.roles[1] in ('DM', 'CM', 'AM') then 'MID'
           else 'ATT' end as line,
      nullif(f.season_stats->>'rating', '')::numeric as rating,
      coalesce((f.season_stats->>'minutes')::numeric, 0) as minutes,
      (select avg(x::numeric) from jsonb_array_elements_text(coalesce(f.season_stats->'recent', '[]'::jsonb)) x) as recent_avg,
      jsonb_array_length(coalesce(f.season_stats->'recent', '[]'::jsonb)) as recent_n
    from public.footballers f
    where f.active and f.season_stats is not null
  ), lines as (
    select line, avg(rating) as mean
    from base where rating is not null and minutes >= 270
    group by line
  ), scored as (
    select b.id, b.line,
      -- shrink toward the line average: season by minutes, recent by matches
      l.mean + (coalesce(b.rating, l.mean) - l.mean) * (b.minutes / (b.minutes + 540))
        * case when b.recent_n > 0 then 0.4 else 1 end
      + case when b.recent_n > 0 then (b.recent_avg - l.mean) * (b.recent_n / (b.recent_n + 2.0)) * 0.6 else 0 end as score
    from base b join lines l using (line)
  ), spread as (
    select line, avg(score) as mean, greatest(stddev_pop(score), 0.05) as sd from scored group by line
  ), u as (
    update public.footballers f
    set form = greatest(-3, least(3, round((s.score - p.mean) / p.sd, 1)))
    from scored s join spread p using (line)
    where f.id = s.id
    returning 1
  )
  select count(*)::integer from u;
$$;

revoke all on function public.recompute_form() from public, anon, authenticated;
grant execute on function public.recompute_form() to service_role;

select public.recompute_form();
