import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { overLimit, playFirstMatch } from '@/lib/engine-server/first-match';
import { draftOf } from '@/lib/first/deal';
import { asClubLook, GROUNDS, NICKS, NOUNS, WORDS } from '@/lib/club-look';

export const maxDuration = 60;

// The name shows on a public page, so only names the game itself makes up are taken.
const made = (name: string) => { const [w, n, ...rest] = name.split(' '); return !rest.length && WORDS.includes(w) && NOUNS.includes(n); };
const Body = z.object({
  seed: z.number().int().min(0).max(1_000_000),
  picks: z.array(z.number().int().min(0).max(2)).length(11),
  club: z.object({
    name: z.string().refine(made), short: z.string().regex(/^[A-Z]{3}$/), nick: z.string().refine((s) => NICKS.includes(s)),
    ground: z.string().refine((s) => GROUNDS.includes(s)), est: z.string().regex(/^1[89]\d\d$/), look: z.unknown(),
  }),
});

// A visitor's first match, before any account. The browser sends only the deal's
// seed and which cards were taken; the server works out the rest and plays it.
export async function POST(req: Request) {
  const body = Body.safeParse(await req.json().catch(() => null));
  const look = body.success ? asClubLook(body.data.club.look) : null;
  if (!body.success || !look) return NextResponse.json({ error: 'That draft could not be read' }, { status: 400 });
  const { seed, picks, club } = body.data;
  try { draftOf(seed, picks); } catch { return NextResponse.json({ error: 'That draft is not allowed' }, { status: 400 }); }

  const admin = createAdminClient();
  try {
    const { asker, over } = await overLimit(admin, req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? 'local');
    if (over) return NextResponse.json({ error: 'That is a lot of matches. Try again in an hour.' }, { status: 429 });
    return NextResponse.json(await playFirstMatch(admin, seed, picks, { ...club, look }, asker));
  } catch (e) {
    console.error('first match failed', e);
    return NextResponse.json({ error: 'The match could not be played' }, { status: 500 });
  }
}
