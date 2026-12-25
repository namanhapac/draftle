import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { startMatchdayClock } from '@/lib/engine-server/live-steps';

// A manager with nothing left to play this matchday has the game open, so the matches they wait
// for go on the clock: READY_LIMIT later those start, or are simulated if neither manager is ready.
// Their screen asks for this by itself. (Pressing Ready does the same for the whole matchday.)
export async function POST(_req: Request, ctx: RouteContext<'/api/games/[id]/start-clock'>) {
  const { id } = await ctx.params;
  const err = (error: string, status: number) => NextResponse.json({ error }, { status });
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  const uid = auth?.claims?.sub as string | undefined;
  if (!uid) return err('Sign in first', 401);
  const admin = createAdminClient();
  const [{ data: game }, { data: clubs }, { data: open }] = await Promise.all([
    admin.from('games').select('status').eq('id', id).maybeSingle(),
    admin.from('clubs').select('id, owner_id, is_bot').eq('game_id', id),
    admin.from('fixtures').select('id, matchday, home_club_id, away_club_id, status').eq('game_id', id).neq('status', 'played').order('matchday'),
  ]);
  const mine = clubs?.find((c) => c.owner_id === uid && !c.is_bot);
  if (!mine) return err('Game not found', 404);
  if (game?.status !== 'in_season' || !open?.length) return err('There is nothing left to play', 409);
  const day = open.filter((f) => f.matchday === open[0].matchday);
  if (day.some((f) => f.home_club_id === mine.id || f.away_club_id === mine.id)) return err('Play your own match first', 409);
  try {
    await startMatchdayClock(admin, id, open[0].matchday);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error('starting the kick-off clock failed', id, e);
    return err('Could not start the clock', 500);
  }
}
