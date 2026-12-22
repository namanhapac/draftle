import 'server-only';
import type { createAdminClient } from '@/lib/supabase/admin';
import { ENGINE_VERSION, TEST_ENGINE_VERSION } from './run.ts';

/**
 * The engine a game's next match kicks off on: the test engine when a staff host
 * switched it on and every manager in the game is staff, else the live one.
 * Anything unclear (a failed read, a manager without a profile) means the live one.
 */
export async function engineFor(admin: ReturnType<typeof createAdminClient>, gameId: string): Promise<string> {
  const { data: game } = await admin.from('games').select('test_engine').eq('id', gameId).maybeSingle();
  if (!game?.test_engine) return ENGINE_VERSION;
  const { data: clubs } = await admin.from('clubs').select('owner_id').eq('game_id', gameId).not('owner_id', 'is', null);
  const owners = [...new Set((clubs ?? []).map((c) => c.owner_id as string))];
  if (!owners.length) return ENGINE_VERSION;
  const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true }).in('id', owners).eq('is_staff', true);
  return count === owners.length ? TEST_ENGINE_VERSION : ENGINE_VERSION;
}
