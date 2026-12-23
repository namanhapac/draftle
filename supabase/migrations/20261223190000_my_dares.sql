-- Home: matches friends played against your saved teams, newest first, until you
-- have taken them on in return. Only the result card and its public code.
create function public.my_dares()
returns table (code text, card jsonb, played_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select r.code, r.card, r.created_at
  from public.first_runs mine
  join public.first_runs r on r.dare_of = mine.id
  where mine.owner_id = (select auth.uid())
    and r.owner_id is distinct from mine.owner_id
    and r.created_at > now() - interval '14 days'
    and not exists (select 1 from public.first_runs back where back.dare_of = r.id and back.owner_id = mine.owner_id)
  order by r.created_at desc
  limit 5;
$$;
revoke all on function public.my_dares() from public, anon;
grant execute on function public.my_dares() to authenticated;
