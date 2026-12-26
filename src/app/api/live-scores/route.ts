import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { liveState, type LiveScore } from '@/lib/engine-server/live-state';
import { LIVE_SERVER_COLUMNS, type LiveRow } from '@/lib/live-shared';

// Score and minute of live matches, for the screens that list them.
// GET ?ids=fixture,fixture  ->  { [fixture]: { score: [home, away], minute } }
export const maxDuration = 60;

const UUID = /^[0-9a-f-]{36}$/i;

export async function GET(req: Request) {
  const ids = (new URL(req.url).searchParams.get('ids') ?? '').split(',').filter((x) => UUID.test(x)).slice(0, 20);
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  // RLS: only matches of games you are in
  const { data: mine } = ids.length ? await supabase.from('live_matches').select('fixture_id').in('fixture_id', ids).in('phase', ['first_half', 'halftime', 'second_half']) : { data: [] };
  const out: Record<string, Pick<LiveScore, 'score' | 'minute'>> = {};
  if (mine?.length) {
    const admin = createAdminClient();
    const { data: lives } = await admin.from('live_matches').select(LIVE_SERVER_COLUMNS).in('fixture_id', mine.map((x) => x.fixture_id));
    await Promise.all(((lives ?? []) as unknown as LiveRow[]).map(async (l) => {
      try {
        const s = await liveState(admin, l);
        if (s) out[l.fixture_id] = { score: s.score, minute: s.minute };
      } catch (e) {
        console.error('live score failed', l.fixture_id, e);
      }
    }));
  }
  return NextResponse.json(out, { headers: { 'Cache-Control': 'private, no-store' } });
}
