-- Who takes set pieces, chosen by the manager: { penalties, freeKicks,
-- cornersLeft, cornersRight }, each a footballer id. A missing key, or a player
-- who isn't on the pitch, leaves it to the match engine.
alter table public.clubs add column if not exists set_pieces jsonb not null default '{}'::jsonb;

grant update (set_pieces) on public.clubs to authenticated;
