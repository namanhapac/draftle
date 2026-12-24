import 'server-only';
import type { User } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Where a confirmation link leads: to the game a friend invited the player to, or
 * to keeping the club they signed up for, when one is still waiting. The link in
 * the email always says /games and may be opened in another browser, so both
 * travel on the new account itself.
 */
export async function afterSignIn(user: User | null, next: string): Promise<string> {
  // only the link that confirms the account: a sign-in weeks later goes home
  const invite = user?.user_metadata?.invite;
  const justConfirmed = Date.now() - Date.parse(user?.email_confirmed_at ?? '') < 5 * 60_000;
  if (next === '/games' && justConfirmed && typeof invite === 'string' && /^[A-HJ-NP-Z2-9]{3,4}$/.test(invite)) return `/join?code=${invite}`;

  const run = user?.user_metadata?.first_run;
  if (next !== '/games' || typeof run !== 'string' || !/^[0-9a-f-]{36}$/.test(run)) return next;
  const { data } = await createAdminClient().from('first_runs').select('id').eq('id', run).is('owner_id', null).not('match', 'is', null).maybeSingle();
  return data ? `/keep?run=${run}` : next;
}
