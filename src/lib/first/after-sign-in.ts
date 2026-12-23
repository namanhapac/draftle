import 'server-only';
import type { User } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Where a confirmation link leads: to keeping the club the player signed up for,
 * when one is still waiting. The link in the email always says /games and may be
 * opened in another browser, so the club travels on the new account itself.
 */
export async function afterSignIn(user: User | null, next: string): Promise<string> {
  const run = user?.user_metadata?.first_run;
  if (next !== '/games' || typeof run !== 'string' || !/^[0-9a-f-]{36}$/.test(run)) return next;
  const { data } = await createAdminClient().from('first_runs').select('id').eq('id', run).is('owner_id', null).not('match', 'is', null).maybeSingle();
  return data ? `/keep?run=${run}` : next;
}
