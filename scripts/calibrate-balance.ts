// Balance check for the match engine using the real draft pool.
//
// Builds squads from the players in the real-players migration and plays many
// matches between them, reporting win/draw/loss and goals by strength gap.
//
// Usage: node --experimental-strip-types scripts/calibrate-balance.ts [matchesPerPairing]

import { readFileSync } from 'node:fs';
import { simulate } from '../src/lib/engine-server/run.ts';
import { SPATIAL } from '../src/lib/engine/spatial.ts';
import { buildSheet, type ClubRow, type FootballerRow } from '../src/lib/engine-server/sheet.ts';

interface PoolRow extends FootballerRow { price: number; overall: number }

function loadPool(): PoolRow[] {
  const sql = readFileSync(new URL('../supabase/migrations/20261217100000_real_players.sql', import.meta.url), 'utf8');
  const out: PoolRow[] = [];
  const re = /^\('((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', [^\n]*?array\[([^\]]*)\]::text\[\], '([^']*)'::jsonb, [-\d.]+, '((?:[^']|'')*)'::jsonb, (\d+), (\d+),/gm;
  for (const m of sql.matchAll(re)) {
    out.push({
      id: m[1], name: m[2].replace(/''/g, "'"), short_name: m[3].replace(/''/g, "'"), nation: m[4],
      roles: m[5].split(',').map((s) => s.trim().replace(/'/g, '')),
      attrs: JSON.parse(m[6]), form: 0, splits: null, spells: JSON.parse(m[7].replace(/''/g, "'")),
      kit_number: null, price: Number(m[8]), overall: Number(m[9]),
    });
  }
  return out;
}

const pool = loadPool();
if (pool.length < 2000) throw new Error(`parsed only ${pool.length} players`);

// A squad: best affordable XI-ish build. Fill a 4-3-3 shape from players inside an overall band.
const NEED: string[] = ['GK', 'GK', 'LB', 'RB', 'CB', 'CB', 'CB', 'DM', 'CM', 'CM', 'CM', 'LW', 'RW', 'ST', 'ST', 'LB', 'RB', 'AM'];
const used = new Set<string>(); // across squads: a player belongs to one club
function squadInBand(lo: number, hi: number, offset: number): FootballerRow[] {
  const out: FootballerRow[] = [];
  for (const role of NEED) {
    // natural role first, then anyone who can play it; best under the band's top
    const cands = pool.filter((p) => p.overall <= hi && !used.has(p.id) && (role === 'GK' ? p.roles[0] === 'GK' : p.roles.includes(role) && p.roles[0] !== 'GK'));
    cands.sort((a, b) => b.overall - a.overall);
    const inBand = cands.filter((p) => p.overall >= lo);
    const p = inBand.length ? inBand[Math.min(offset, inBand.length - 1)] : cands[0];
    if (!p) throw new Error(`no ${role} in ${lo}-${hi}`);
    used.add(p.id);
    out.push(p);
  }
  return out;
}
const avgXI = (s: FootballerRow[]) => (s as PoolRow[]).slice(0, 15).reduce((a, p) => a + p.overall, 0) / 15;

function club(name: string): ClubRow {
  return { id: name, name, short_code: name.slice(0, 3).toUpperCase(), formation: '4-3-3', starting_xi: [], bench: [], mentality: 'balanced', tactics: {} };
}

const N = Number(process.argv[2] ?? 60);
// optional: only these pairing indices (comma list), and knob overrides via env
const only = process.argv[3]?.split(',').map(Number);
if (process.env.SPREAD) SPATIAL.attrSpread = Number(process.env.SPREAD);
if (process.env.DAY) SPATIAL.dayVariance = Number(process.env.DAY);
if (process.env.XG) SPATIAL.xgScale = Number(process.env.XG);
const tiers: [string, number, number, number][] = [
  ['Allstars', 86, 99, 0],
  ['Strong', 83, 86, 0],
  ['Good', 80, 83, 0],
  ['Mid', 77, 80, 0],
  ['Weak', 72, 76, 0],
  ['Good-B', 80, 83, 0],
];
const squads = tiers.map(([n, lo, hi, off]) => ({ n, squad: squadInBand(lo, hi, off) }));
for (const s of squads) console.log(`${s.n.padEnd(9)} avg ovr ${avgXI(s.squad).toFixed(1)}`);

const pairs: [number, number][] = [[2, 5], [0, 1], [0, 2], [1, 2], [2, 3], [0, 4], [3, 4], [1, 3]];
let seed = 1 + (only?.[0] ?? 0) * 10000;
let tG = 0, tM = 0;
for (const [pi, [a, b]] of pairs.entries()) {
  if (only && !only.includes(pi)) continue;
  let w = 0, d = 0, l = 0, gf = 0, ga = 0, big = 0;
  for (let i = 0; i < N; i++) {
    // alternate home/away so home edge cancels
    const homeA = i % 2 === 0;
    const sa = buildSheet(club(squads[a].n), squads[a].squad);
    const sb = buildSheet(club(squads[b].n), squads[b].squad);
    const r = homeA ? simulate(sa, sb, seed++) : simulate(sb, sa, seed++);
    const [x, y] = homeA ? r.score : [r.score[1], r.score[0]];
    gf += x; ga += y;
    if (x > y) w++; else if (x === y) d++; else l++;
    if (x - y >= 4) big++;
  }
  tG += gf + ga; tM += N;
  const gap = avgXI(squads[a].squad) - avgXI(squads[b].squad);
  console.log(`${squads[a].n.padEnd(9)} v ${squads[b].n.padEnd(9)} gap ${gap.toFixed(1).padStart(4)}  W ${(100 * w / N).toFixed(0).padStart(3)}% D ${(100 * d / N).toFixed(0).padStart(3)}% L ${(100 * l / N).toFixed(0).padStart(3)}%  goals ${(gf / N).toFixed(2)}-${(ga / N).toFixed(2)}  4+ margin ${(100 * big / N).toFixed(0)}%`);
}
console.log(`goals per match overall ${(tG / tM).toFixed(2)}`);
