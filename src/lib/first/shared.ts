import 'server-only';
import { cacheLife } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import type { ResultCard } from './card';

/** The result card behind a shared link. A card never changes, so it is remembered. */
export async function sharedCard(code: string): Promise<ResultCard | null> {
  'use cache';
  cacheLife('days');
  if (!/^[A-Z2-9]{7}$/.test(code)) return null;
  const { data, error } = await createAdminClient().from('first_runs').select('card').eq('code', code).maybeSingle();
  if (error) throw error;
  return (data?.card as ResultCard | undefined) ?? null;
}
