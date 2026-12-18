-- Player roles for the starting XI (poacher, false nine, deep-lying playmaker...),
-- one role key per XI slot, same order as starting_xi. Keys live in
-- src/lib/engine/duties.ts; unknown keys fall back to the position's standard role.
alter table public.clubs add column if not exists xi_roles jsonb not null default '[]'::jsonb;

grant update (xi_roles) on public.clubs to authenticated;
