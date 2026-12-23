import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { STEPS } from '@/lib/first/steps';

const Body = z.object({ visit: z.uuid(), step: z.enum(STEPS) });

// Counts how far new players get. No account, address or page is stored: just a
// random number for the browser tab and the step it reached.
export async function POST(req: Request) {
  const body = Body.safeParse(await req.json().catch(() => null));
  if (!body.success) return new Response(null, { status: 400 });
  const { error } = await createAdminClient().from('first_steps').upsert(body.data, { onConflict: 'visit,step', ignoreDuplicates: true });
  if (error) console.error('counting a step failed', error);
  return new Response(null, { status: 204 });
}
