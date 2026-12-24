import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { moveOn } from '@/lib/engine-server/live-steps';

// Playing out a second half takes a few seconds, and several matches can be due at once.
export const maxDuration = 300;

// Moves on matches left standing (paused, at half-time, or with nobody watching) that other
// managers in the game wait for. Any member's screen asks when one is due; the server decides.
export async function POST(_req: Request, ctx: RouteContext<'/api/games/[id]/move-on'>) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  // RLS: only members can see the game
  const { data: game } = await supabase.from('games').select('id, status').eq('id', id).maybeSingle();
  if (!game) return NextResponse.json({ error: 'Game not found' }, { status: 404 });
  if (game.status !== 'in_season') return NextResponse.json({ moved: 0 });
  try {
    return NextResponse.json({ moved: await moveOn(createAdminClient(), id) });
  } catch (e) {
    console.error('moving matches on failed', id, e);
    return NextResponse.json({ error: 'Could not move the match on' }, { status: 500 });
  }
}
