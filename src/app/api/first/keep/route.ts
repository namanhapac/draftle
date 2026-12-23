import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { currentUserId } from '@/lib/supabase/server';

// Keep your club: puts a first match on the signed-in player's account.
export async function POST(req: Request) {
  const body = z.object({ run: z.uuid() }).safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: 'That link is not right' }, { status: 400 });
  const user = await currentUserId();
  if (!user) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
  const { data, error } = await createAdminClient().rpc('claim_first_run', { p_run: body.data.run, p_user: user });
  if (error) {
    const known = /^(That club is gone|Someone else kept)/.test(error.message);
    if (!known) console.error('keeping a club failed', error);
    return NextResponse.json({ error: known ? error.message : 'The club could not be saved' }, { status: known ? 409 : 500 });
  }
  return NextResponse.json({ game: data });
}
