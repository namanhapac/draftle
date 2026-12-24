-- A manager who never presses Ready can't hold up a matchday: once starts_at is set, the match
-- kicks off at that time with whoever is there and the lineups as saved. Set by the server when
-- one manager is ready and others in the game wait, or when a waiting manager puts the clock on.
alter table public.live_matches add column starts_at timestamptz;
