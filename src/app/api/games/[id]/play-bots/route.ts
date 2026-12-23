import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { playBotFixtures } from '@/lib/engine-server/play-fixture';

// Bot matches can run back to back, a few seconds each, so allow five minutes.
export const maxDuration = 300;

// Plays the bot vs bot fixtures that are up next. Any manager in the game can
// trigger it (the hub does when it sees one waiting).
export async function POST(_req: Request, ctx: RouteContext<'/api/games/[id]/play-bots'>) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  // RLS: only members can see the game
  const { data: game } = await supabase.from('games').select('id, status').eq('id', id).maybeSingle();
  if (!game) return NextResponse.json({ error: 'Game not found' }, { status: 404 });
  if (game.status !== 'in_season') return NextResponse.json({ played: 0 });
  const played = await playBotFixtures(createAdminClient(), id);
  return NextResponse.json({ played });
}
