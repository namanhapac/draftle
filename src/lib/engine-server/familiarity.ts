import type { SupabaseClient } from '@supabase/supabase-js';
import { familiarityFrom, type ShapeFamiliarity } from '../engine/familiarity.ts';

/**
 * Formations a club started its played matches with, oldest first, read from
 * the stored team sheets. Works with the admin client or a member's client.
 */
export async function formationHistory(db: SupabaseClient, clubId: string): Promise<string[]> {
  const { data: fx } = await db
    .from('fixtures')
    .select('id, matchday, home_club_id')
    .or(`home_club_id.eq.${clubId},away_club_id.eq.${clubId}`)
    .eq('status', 'played')
    .order('matchday');
  if (!fx?.length) return [];
  const { data: ms } = await db
    .from('matches')
    .select('fixture_id, home_formation:home_sheet->>formation, away_formation:away_sheet->>formation')
    .in('fixture_id', fx.map((f) => f.id));
  const byFixture = new Map((ms ?? []).map((m) => [m.fixture_id as string, m]));
  const out: string[] = [];
  for (const f of fx) {
    const m = byFixture.get(f.id as string) as { home_formation?: string; away_formation?: string } | undefined;
    const shape = m ? (f.home_club_id === clubId ? m.home_formation : m.away_formation) : undefined;
    if (shape) out.push(shape);
  }
  return out;
}

export async function clubFamiliarity(db: SupabaseClient, clubId: string): Promise<ShapeFamiliarity> {
  return familiarityFrom(await formationHistory(db, clubId));
}
