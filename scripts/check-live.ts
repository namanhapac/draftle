// Checks that live matches (run to half-time, then on) match a straight run,
// and that half-time changes go in. Usage: node --experimental-strip-types scripts/check-live.ts
import { readFileSync } from 'node:fs';
import { simulate } from '../src/lib/engine-server/run.ts';
import { buildSheet, type FootballerRow } from '../src/lib/engine-server/sheet.ts';
import { runLive, currentXI, availableSubs, resultOf, liveRatings } from '../src/lib/engine-server/live.ts';

const sql = readFileSync(new URL('../supabase/migrations/20261217100000_real_players.sql', import.meta.url), 'utf8');
const pool: FootballerRow[] = [];
const re = /^\('((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', [^\n]*?array\[([^\]]*)\]::text\[\], '([^']*)'::jsonb, [-\d.]+, '((?:[^']|'')*)'::jsonb, (\d+), (\d+),/gm;
for (const m of sql.matchAll(re)) pool.push({ id: m[1], name: m[2], short_name: m[3], nation: m[4], roles: m[5].split(',').map((s) => s.trim().replace(/'/g, '')), attrs: JSON.parse(m[6]), form: 0, splits: null, spells: [], kit_number: null });
const NEED = ['GK', 'GK', 'LB', 'RB', 'CB', 'CB', 'CB', 'DM', 'CM', 'CM', 'CM', 'LW', 'RW', 'ST', 'ST', 'LB', 'RB', 'AM'];
const used = new Set<string>();
const squad = () => NEED.map((r) => { const p = pool.find((x) => !used.has(x.id) && x.roles[0] === r)!; used.add(p.id); return p; });
const club = (n: string) => ({ id: n, name: n, short_code: n.slice(0, 3), formation: '4-3-3', starting_xi: [], bench: [], mentality: 'balanced', tactics: {} });
const h = buildSheet(club('Home'), squad()), a = buildSheet(club('Away'), squad());
let same = 0;
for (let seed = 1; seed <= 20; seed++) {
  const s = simulate(h, a, seed), l = resultOf(runLive(h, a, seed, null));
  if (s.score.join() === l.score.join() && s.events.length === l.events.length) same++;
}
console.log('same as straight run:', same, '/ 20');
const ht = runLive(h, a, 7, null, true);
const xi = currentXI(ht, 0), subs = availableSubs(ht, 0);
const change = { formation: '4-4-2', xi: [...xi.slice(0, 9), subs[0], subs[1]], mentality: 'attacking', tactics: { pressing: 'high' } };
const m = runLive(h, a, 7, { home: change });
console.log('subs at HT:', m.events.filter((e) => e.kind === 'sub' && e.minute <= 46).length, 'formation', m.formationOf(0), 'mentality', m.mentalityOf(0));
const r = liveRatings(m, 3000);
console.log('live ratings sample', [...r.entries()].slice(0, 4));
