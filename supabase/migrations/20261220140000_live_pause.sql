-- Live matches can be paused and resumed by either manager, and open paused at
-- kick-off until a manager presses play. While paused the clock holds at anchor_vt.
alter table public.live_matches
  add column paused boolean not null default false,
  add column paused_by text check (paused_by in ('home', 'away'));
