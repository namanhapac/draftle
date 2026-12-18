-- Live matches: both managers ready up, then every screen plays the same match
-- in sync. One row per fixture that has been readied; the server writes it
-- (service role), members read it and get changes over Realtime.
--
-- Clocks: the match is at match time anchor_vt at real time anchor_at, running
-- at `speed`; each browser works out the current moment from those.

create table public.live_matches (
  fixture_id uuid primary key references public.fixtures (id) on delete cascade,
  game_id uuid not null references public.games (id) on delete cascade,
  phase text not null default 'pregame'
    check (phase in ('pregame', 'first_half', 'halftime', 'second_half', 'done')),
  home_ready boolean not null default false,
  away_ready boolean not null default false,
  seed bigint,
  home_sheet jsonb,
  away_sheet jsonb,
  ht_changes jsonb not null default '{}'::jsonb,   -- {"home": {...}, "away": {...}}
  ht_home_ready boolean not null default false,
  ht_away_ready boolean not null default false,
  speed text not null default 'normal' check (speed in ('slow', 'normal', 'fast')),
  anchor_vt real not null default 0,
  anchor_at timestamptz,
  phase_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index live_matches_game_idx on public.live_matches (game_id);

alter table public.live_matches enable row level security;
create policy "members read live matches" on public.live_matches
  for select to authenticated using (public.is_game_member(game_id));
grant select on public.live_matches to authenticated;
grant all on public.live_matches to service_role;

-- Half-time changes are part of the match: replays apply them too.
alter table public.matches add column ht_changes jsonb;
grant select (ht_changes) on public.matches to authenticated;

alter publication supabase_realtime add table public.live_matches;
