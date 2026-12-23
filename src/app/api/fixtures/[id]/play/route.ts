import { after, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { playBotFixtures, playFixture } from '@/lib/engine-server/play-fixture';

// Bot matches can run back to back, a few seconds each, so allow five minutes.
export const maxDuration = 300;

// Plays a fixture on the server so nobody can tamper with the result.
// Any manager in the game can trigger it; replaying returns the stored match.
// Afterwards any bot vs bot fixtures that are now up are played as well.
export async function POST(_req: Request, ctx: RouteContext<'/api/fixtures/[id]/play'>) {
  const { id } = await ctx.params;

  // who is asking, and can they see this fixture? (RLS: members only)
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  const { data: fixture } = await supabase
    .from('fixtures')
    .select('id, game_id, matchday, home_club_id, away_club_id, status, stage')
    .eq('id', id)
    .maybeSingle();
  if (!fixture) return NextResponse.json({ error: 'Fixture not found' }, { status: 404 });

  const admin = createAdminClient();
  // matches with a person in charge are played live (see ../live)
  const { data: humans } = await admin.from('clubs').select('id').in('id', [fixture.home_club_id, fixture.away_club_id]).eq('is_bot', false).not('owner_id', 'is', null);
  if (humans?.length && fixture.status !== 'played') return NextResponse.json({ error: 'This match is played live: both managers kick off from the match page' }, { status: 409 });
  // bot vs bot fixtures from earlier matchdays never block a human's match
  await playBotFixtures(admin, fixture.game_id);
  const res = await playFixture(admin, fixture);
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  if (!res.replay) after(() => playBotFixtures(admin, fixture.game_id));
  return NextResponse.json(res.replay ? { match: res.match, replay: true } : { match: res.match });
}
