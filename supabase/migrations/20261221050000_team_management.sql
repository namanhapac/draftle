-- Team management during a live match: either manager can change shape, roles,
-- game plan and make subs at any minute. A change goes in at the next stoppage
-- and the rest of the match is simulated again from there. The match holds
-- while a manager has team management open.
alter table public.live_matches
  add column changes jsonb not null default '[]'::jsonb,   -- [{at, half, side, change}], in the order made
  add column managing text check (managing in ('home', 'away'));

-- Replays of a played match apply these too (half-time ones stay in ht_changes).
alter table public.matches add column changes jsonb;
grant select (changes) on public.matches to authenticated;
