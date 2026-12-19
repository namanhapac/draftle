-- Club identity: crest + kits + pitch look, nickname and founded year, set on the Your club step.
-- Managers write these on their own club right after create_game / join_game (update own club policy).
alter table public.clubs
  add column club_look jsonb,
  add column nickname text,
  add column founded smallint;

alter table public.clubs
  add constraint clubs_club_look_size check (club_look is null or pg_column_size(club_look) < 2048),
  add constraint clubs_nickname_len check (nickname is null or char_length(nickname) <= 30),
  add constraint clubs_founded_range check (founded is null or founded between 1800 and 2100);

grant update (club_look, nickname, founded, home_ground) on public.clubs to authenticated;

-- "Your clubs" lists a manager's recent clubs across games
create index if not exists clubs_owner_created_idx on public.clubs (owner_id, created_at desc);
