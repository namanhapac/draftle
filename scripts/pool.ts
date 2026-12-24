// The draft pool as the migrations hold it, for scripts that play matches without a database.
import { readFileSync } from 'node:fs';
import type { FootballerRow } from '../src/lib/engine-server/sheet.ts';

export interface PoolRow extends FootballerRow { overall: number }

export function loadPool(): PoolRow[] {
  const sql = readFileSync(new URL('../supabase/migrations/20261217100000_real_players.sql', import.meta.url), 'utf8');
  const out: PoolRow[] = [];
  const re = /^\('((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', [^\n]*?array\[([^\]]*)\]::text\[\], '([^']*)'::jsonb, [-\d.]+, '((?:[^']|'')*)'::jsonb, (\d+), (\d+),/gm;
  for (const m of sql.matchAll(re)) {
    out.push({
      id: m[1], name: m[2].replace(/''/g, "'"), short_name: m[3].replace(/''/g, "'"), nation: m[4],
      roles: m[5].split(',').map((s) => s.trim().replace(/'/g, '')),
      attrs: JSON.parse(m[6]), form: 0, splits: null, spells: JSON.parse(m[7].replace(/''/g, "'")),
      kit_number: null, overall: Number(m[9]),
    });
  }
  if (out.length < 2000) throw new Error(`parsed only ${out.length} players`);
  // Detailed attributes are merged in by a later migration.
  const det = readFileSync(new URL('../supabase/migrations/20261219100000_detailed_attributes.sql', import.meta.url), 'utf8');
  const byId = new Map(out.map((p) => [p.id, p]));
  for (const m of det.matchAll(/^\('((?:[^']|'')*)', '([^']*)'::jsonb\)/gm)) {
    const p = byId.get(m[1]);
    if (p) p.attrs = { ...p.attrs, ...JSON.parse(m[2]) };
  }
  // So are the good foot (first migration) and the weaker foot and traits (a later one).
  for (const m of sql.matchAll(/^\('((?:[^']|'')*)', [^\n]*, '(Right|Left)', '\{[^\n]*$/gm)) {
    const p = byId.get(m[1]);
    if (p) p.foot = m[2];
  }
  const hab = readFileSync(new URL('../supabase/migrations/20261224120000_weak_foot_and_traits.sql', import.meta.url), 'utf8');
  for (const m of hab.matchAll(/^\('((?:[^']|'')*)', (\d), '\{([^}]*)\}'\)/gm)) {
    const p = byId.get(m[1]);
    if (p) { p.weak_foot = Number(m[2]); p.traits = m[3] ? m[3].split(',') : []; }
  }
  return out;
}
