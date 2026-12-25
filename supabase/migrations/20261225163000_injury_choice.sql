-- A player of a person's club gets hurt: the match holds on every screen while that manager
-- picks who comes on, for 20 seconds at most. Null while nobody is choosing.
-- { side, id, t, until, bench: [ids who can come on], on?: who is coming on }
alter table public.live_matches add column injury jsonb;
