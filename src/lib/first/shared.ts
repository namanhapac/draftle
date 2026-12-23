import 'server-only';
import { cacheLife } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import type { ResultCard } from './card';
import { draftOf } from './deal';

/** A finished first match: its card, and the draft a friend can try to beat. */
export interface SharedRun { id: string; seed: number; picks: number[]; card: ResultCard }

/** The match behind a shared link. It never changes, so it is remembered. */
export async function sharedRun(code: string): Promise<SharedRun | null> {
  'use cache';
  cacheLife('days');
  if (!/^[A-Z2-9]{7}$/.test(code)) return null;
  const { data, error } = await createAdminClient().from('first_runs').select('id, seed, picks, card').eq('code', code).maybeSingle();
  if (error) throw error;
  return (data as SharedRun | null) ?? null;
}

/** False when the cards have changed since that draft, so it can't be played again. */
export function canDare({ seed, picks, card }: SharedRun): boolean {
  try { return draftOf(seed, picks).mine.every((t, i) => t.card.name === card.xi[i]); } catch { return false; }
}
