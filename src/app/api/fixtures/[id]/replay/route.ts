import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { inputFromLive, inputFromMatch, replayLink, type ReplayPart } from '@/lib/engine-server/replay-store';
import { LIVE_SERVER_COLUMNS, type LiveRow } from '@/lib/live-shared';

// Building a replay that isn't stored yet simulates the match once (about a second).
export const maxDuration = 30;

// The replay file for a match: a short-lived link to download it. The server
// simulates every match; the browser only draws the frames in this file.
//
// GET ?part=first  the live first half (no changes yet) with the half-time state
// GET ?part=final  the match as played, or as it stands in a live second half
export async function GET(req: Request, ctx: RouteContext<'/api/fixtures/[id]/replay'>) {
  const { id } = await ctx.params;
  const part: ReplayPart = new URL(req.url).searchParams.get('part') === 'first' ? 'first' : 'final';

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  // RLS: members only (staff can open any match in the screen viewer)
  const { data: member } = await supabase.from('fixtures').select('id').eq('id', id).maybeSingle();
  if (!member) {
    const { data: staff } = await supabase.rpc('is_staff');
    if (!staff) return NextResponse.json({ error: 'Match not found' }, { status: 404 });
  }

  const admin = createAdminClient();
  const { data: fixture } = await admin.from('fixtures').select('id, game_id').eq('id', id).maybeSingle();
  if (!fixture) return NextResponse.json({ error: 'Match not found' }, { status: 404 });
  const { data: match } = await admin.from('matches').select('seed, engine_version, home_sheet, away_sheet, ht_changes, changes').eq('fixture_id', id).maybeSingle();
  let input = null;
  if (match) input = inputFromMatch(match, part);
  else {
    const { data: live } = await admin.from('live_matches').select(LIVE_SERVER_COLUMNS).eq('fixture_id', id).maybeSingle();
    if (!live) return NextResponse.json({ error: 'This match has not kicked off' }, { status: 404 });
    input = inputFromLive(live as LiveRow, part);
  }
  if (!input) return NextResponse.json({ error: 'Replay unavailable for matches from an older engine' }, { status: 410 });

  try {
    const url = await replayLink(admin, fixture.game_id, id, input);
    return NextResponse.json({ url }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (e) {
    console.error('replay failed', id, e);
    return NextResponse.json({ error: 'The replay could not be loaded' }, { status: 500 });
  }
}
