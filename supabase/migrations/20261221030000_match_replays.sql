-- Match replays: the server simulates each match once and stores a compact
-- replay file (events, ball flights and every frame of positions, gzipped,
-- about 450 KB). The match page downloads it through a short-lived signed URL
-- from /api/fixtures/[id]/replay and only draws it. Private bucket: only the
-- server (service role) reads and writes it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('replays', 'replays', false, 10485760, array['application/octet-stream'])
on conflict (id) do nothing;
