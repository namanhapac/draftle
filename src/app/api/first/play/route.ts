import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { overLimit, playFirstMatch, poolRows } from '@/lib/engine-server/first-match';
import { draftOf } from '@/lib/first/deal';
import { dailyOpen, dailySeed, LAST_SEED } from '@/lib/first/daily';
import { currentUserId } from '@/lib/supabase/server';
import { canDare, sharedRun } from '@/lib/first/shared';
import { asClubLook, GROUNDS, NICKS, NOUNS, WORDS } from '@/lib/club-look';

export const maxDuration = 60;

// The name shows on a public page, so only names the game itself makes up are taken.
const made = (name: string) => { const [w, n, ...rest] = name.split(' '); return !rest.length && WORDS.includes(w) && NOUNS.includes(n); };
const Body = z.object({
  seed: z.number().int().min(0).max(LAST_SEED + 100_000),
  picks: z.array(z.number().int().min(0).max(2)).length(11),
  dare: z.string().optional(), // the shared code of the friend's match
  daily: z.iso.date().optional(), // the day, when it is the daily draft
  club: z.object({
    name: z.string().refine(made), short: z.string().regex(/^[A-Z]{3}$/), nick: z.string().refine((s) => NICKS.includes(s)),
    ground: z.string().refine((s) => GROUNDS.includes(s)), est: z.string().regex(/^1[89]\d\d$/), look: z.unknown(),
  }),
});

// A visitor's first match, before any account. The browser sends only the deal's
// seed and which cards were taken; the server works out the rest and plays it.
// It answers in two lines of JSON: the first half, then the whole match.
export async function POST(req: Request) {
  const json = await req.json().catch(() => null);
  // sent a few cards before the end, so the server is awake and knows the players by the last pick
  if (json?.warm === true) {
    await poolRows(createAdminClient()).catch((e) => console.error('reading the first players failed', e));
    return new Response(null, { status: 204 });
  }
  const body = Body.safeParse(json);
  const look = body.success ? asClubLook(body.data.club.look) : null;
  if (!body.success || !look) return NextResponse.json({ error: 'That draft could not be read' }, { status: 400 });
  const { seed, picks, club, dare: code, daily: day } = body.data;
  try { draftOf(seed, picks); } catch { return NextResponse.json({ error: 'That draft is not allowed' }, { status: 400 }); }

  const admin = createAdminClient();
  try {
    const dare = code ? await sharedRun(code) : null;
    if (code && (!dare || dare.seed !== seed || !canDare(dare))) return NextResponse.json({ error: 'That dare is gone' }, { status: 404 });
    // the daily draft: one try for each player. Asking again with the same picks plays the same match again.
    if (day ? seed !== dailySeed(day) || !!code : seed > LAST_SEED && !code) return NextResponse.json({ error: 'That draft is not allowed' }, { status: 400 });
    let daily: { day: string; player: string; done: { id: string; code: string } | null } | null = null;
    if (day) {
      const player = await currentUserId();
      if (!player) return NextResponse.json({ error: 'Sign in first' }, { status: 401 });
      const { data: done, error } = await admin.from('first_runs').select('id, code, picks').eq('daily_on', day).eq('owner_id', player).maybeSingle();
      if (error) throw error;
      if (done && done.picks.join() !== picks.join()) return NextResponse.json({ error: 'You have played this draft' }, { status: 409 });
      if (!done && !dailyOpen(day, Date.now())) return NextResponse.json({ error: 'That draft is over' }, { status: 409 });
      daily = { day, player, done };
    }
    const { asker, over } = await overLimit(admin, req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local');
    if (over) return NextResponse.json({ error: 'That is a lot of matches. Try again in an hour.' }, { status: 429 });
    const enc = new TextEncoder();
    return new Response(new ReadableStream<Uint8Array>({
      async start(out) {
        const line = (x: unknown) => { try { out.enqueue(enc.encode(JSON.stringify(x) + '\n')); } catch { /* the visitor left */ } };
        try {
          line(await playFirstMatch(admin, seed, picks, { ...club, look }, asker, { dare, daily }, async (h) => {
            line(h);
            await new Promise((r) => setTimeout(r, 25)); // lets it leave before the second half keeps the server busy
          }));
        } catch (e) {
          console.error('first match failed', e);
          line({ error: 'The match could not be played' });
        }
        try { out.close(); } catch { /* already closed */ }
      },
    }), { headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' } });
  } catch (e) {
    console.error('first match failed', e);
    return NextResponse.json({ error: 'The match could not be played' }, { status: 500 });
  }
}
