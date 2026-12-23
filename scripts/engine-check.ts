// Engine check: measures the match engine, never tunes it.
//
// 1. Tactic matchups: the same squad plays itself, one side changing a single
//    setting. With identical players, no setting should win most of its games
//    against the default; each should have a cost somewhere.
// 2. Real-world ranges: a league of drafted-style squads with mixed tactics,
//    compared with what top-flight football looks like. A number outside its
//    range points at a cause in the engine to fix. Nothing here feeds back
//    into the engine.
//
// 3. Formation balance: each formation against 4-3-3 with identical squads.
// 4. Cost: CPU time and frame memory per match.
// Ends with a PASS/FAIL scorecard against the engine rework plan's pass marks.
//
// 5. Head to head: one tactic against another, identical squads (judge by xG for/against).
//
// Usage: npm run bench -- [matchesPerMatchup] [leagueRounds] [--out results.json] [--only kinds]
//   e.g. npm run bench -- 24 2 --out /tmp/bench-0.12.json
//   --only h2h,underdog,formation runs just those sections (matrix, personnel, formation, underdog, h2h, league).
// Runs on all CPU cores.

import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { simulateWithMatch, ENGINE_VERSION as LIVE_VERSION } from '../src/lib/engine-server/run.ts';
// --version spatial-x.y measures another engine version than the live one (e.g. before it ships).
// Workers don't see the command line, so the parent hands the version over.
const vArg = process.argv.indexOf('--version');
const ENGINE_VERSION: string = isMainThread ? (vArg > 0 ? process.argv[vArg + 1] : LIVE_VERSION) : workerData.version;
import { FORMATIONS } from '../src/lib/engine/formations.ts';
import { writeFileSync } from 'node:fs';
import { buildSheet, type ClubRow, type FootballerRow } from '../src/lib/engine-server/sheet.ts';
import type { TeamSheet } from '../src/lib/engine/types.ts';

interface PoolRow extends FootballerRow { overall: number }

function loadPool(): PoolRow[] {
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
  return out;
}

const NEED = ['GK', 'GK', 'LB', 'RB', 'CB', 'CB', 'CB', 'DM', 'CM', 'CM', 'CM', 'LW', 'RW', 'ST', 'ST', 'LB', 'RB', 'AM'];
function squadsInBands(pool: PoolRow[], bands: [number, number][]): PoolRow[][] {
  const used = new Set<string>();
  return bands.map(([lo, hi], k) => {
    const out: PoolRow[] = [];
    for (const role of NEED) {
      const cands = pool
        .filter((p) => p.overall <= hi && !used.has(p.id) && (role === 'GK' ? p.roles[0] === 'GK' : p.roles.includes(role) && p.roles[0] !== 'GK'))
        .sort((a, b) => b.overall - a.overall);
      const inBand = cands.filter((p) => p.overall >= lo);
      const p = inBand.length ? inBand[k % Math.min(3, inBand.length)] : cands[0];
      if (!p) throw new Error(`no ${role} in ${lo}-${hi}`);
      used.add(p.id);
      out.push(p);
    }
    return out;
  });
}

type Setup = { mentality?: string; tactics?: Record<string, string>; formation?: string };
const club = (name: string, s: Setup): ClubRow => ({ id: name, name, short_code: name.slice(0, 3).toUpperCase(), formation: s.formation ?? '4-3-3', starting_xi: [], bench: [], mentality: s.mentality ?? 'balanced', tactics: s.tactics ?? {} });

/** Same squad under another name, so it can play itself. */
function twin(sheet: TeamSheet, tag: string): TeamSheet {
  const r = (id: string) => `${id}~${tag}`;
  return { ...sheet, name: sheet.name + tag, short: tag, players: sheet.players.map((p) => ({ ...p, id: r(p.id) })), startingXI: sheet.startingXI.map(r), bench: sheet.bench.map(r) };
}

const VARIANTS: Record<string, Setup> = {
  'attacking': { mentality: 'attacking' },
  'defensive': { mentality: 'defensive' },
  'high line': { tactics: { line: 'high' } },
  'deep line': { tactics: { line: 'deep' } },
  'high press': { tactics: { pressing: 'high' } },
  'low press': { tactics: { pressing: 'low' } },
  'fast tempo': { tactics: { tempo: 'fast' } },
  'slow tempo': { tactics: { tempo: 'slow' } },
  'wide': { tactics: { width: 'wide' } },
  'narrow': { tactics: { width: 'narrow' } },
  'all-out (att+high+press+fast)': { mentality: 'attacking', tactics: { line: 'high', pressing: 'high', tempo: 'fast', width: 'wide' } },
  'park the bus (def+deep+low)': { mentality: 'defensive', tactics: { line: 'deep', pressing: 'low' } },
  'counter (def+deep+fast)': { mentality: 'defensive', tactics: { line: 'deep', pressing: 'mid', tempo: 'fast' } },
};
// League setups: what friends actually pick, from yesterday's games plus defaults.
const LEAGUE_SETUPS: Setup[] = [
  {},
  { mentality: 'attacking', tactics: { tempo: 'fast', width: 'wide', pressing: 'high' } },
  { mentality: 'attacking', tactics: { line: 'high', tempo: 'fast', width: 'wide', pressing: 'high' }, formation: '4-2-3-1' },
  { mentality: 'balanced', tactics: { tempo: 'fast', width: 'wide', pressing: 'high' }, formation: '4-2-3-1' },
  { mentality: 'defensive', tactics: { line: 'deep', pressing: 'low', tempo: 'fast' }, formation: '5-3-2' },
  { mentality: 'balanced', tactics: { pressing: 'mid' }, formation: '4-4-2' },
];

// Tactic against tactic: first named is "me" in the table.
const H2H: [string, string][] = [
  ['attacking', 'defensive'],
  ['all-out (att+high+press+fast)', 'park the bus (def+deep+low)'],
  ['all-out (att+high+press+fast)', 'counter (def+deep+fast)'],
  ['high press', 'low press'],
  ['high line', 'deep line'],
  ['attacking', 'counter (def+deep+fast)'],
  ['fast tempo', 'slow tempo'],
  ['wide', 'narrow'],
];

// For a weaker side facing a stronger one, which approach gives the best results?
const UNDERDOG = ['default', 'attacking', 'defensive', 'high press', 'low press', 'all-out (att+high+press+fast)', 'park the bus (def+deep+low)', 'counter (def+deep+fast)'];

interface Job { kind: 'matrix' | 'league' | 'underdog' | 'personnel' | 'formation' | 'h2h'; label: string; home: TeamSheet; away: TeamSheet; seed: number; flip: boolean }
interface Row {
  label: string; kind: Job['kind']; flip: boolean;
  score: [number, number]; shots: [number, number]; onT: [number, number]; xg: [number, number]; corners: [number, number];
  offsides: [number, number]; fouls: [number, number]; yellows: [number, number]; poss: [number, number];
  maxPlayerShots: number; tens: number; ratings: number[]; headers: number; allShots: number;
  passes: number; longPasses: number; pens: number; cpuMs: number; frameMB: number;
  blockShots: [number, number][]; firstScorer: number; shotDists: number[]; chances: Record<string, [number, number]>; boxEv: Record<string, number>;
}

function runJob(j: Job): Row {
  const t0 = performance.now();
  const { match: m, result: r } = simulateWithMatch(j.home, j.away, j.seed, ENGINE_VERSION);
  const cpuMs = performance.now() - t0;
  // Passes = every ball played to a team-mate (ground, through, lofted and crosses); long = lofted 30 m or more.
  const played = m.flights.filter((f) => f.kind === 'pass' || f.kind === 'through' || f.kind === 'long' || f.kind === 'cross');
  const longPasses = played.filter((f) => f.kind === 'long' || (f.peak >= 1.5 && Math.hypot(f.x1 - f.x0, f.y1 - f.y0) >= 30)).length;
  const s = r.stats;
  const pair = (k: keyof (typeof s)[0]) => [s[0][k] as number, s[1][k] as number] as [number, number];
  const lines = r.playerLines.filter((p) => p.minutes > 0);
  const shotEv = r.events.filter((e) => e.shot);
  return {
    label: j.label, kind: j.kind, flip: j.flip, score: r.score,
    passes: played.length, longPasses, pens: r.events.filter((e) => e.kind === 'penalty').length, cpuMs,
    frameMB: m.frames.reduce((t, f) => t + f.byteLength, 0) / 1e6, shots: pair('shots'), onT: pair('onTarget'), xg: pair('xg'), corners: pair('corners'),
    offsides: pair('offsides'), fouls: pair('fouls'), yellows: pair('yellows'), poss: pair('possession'),
    maxPlayerShots: Math.max(...lines.map((p) => p.shots)), tens: lines.filter((p) => (p.rating ?? 0) >= 10).length, ratings: lines.map((p) => p.rating ?? 6),
    headers: shotEv.filter((e) => e.shot!.chance === 'cross' || e.shot!.chance === 'corner').length, allShots: shotEv.length,
    blockShots: [0, 1, 2, 3, 4, 5].map((k) => {
      const b: [number, number] = [0, 0];
      for (const e of shotEv) if (Math.min(5, Math.floor(e.minute / 15)) === k) b[e.team]++;
      return b;
    }),
    // Distance to goal (m) of every shot, from the event position (0..100 of the pitch).
    shotDists: shotEv.filter((e) => e.pos && e.shot!.chance !== 'penalty').map((e) => {
      const x = e.team === 0 ? 100 - e.pos!.x : e.pos!.x; // home attacks toward x = 100
      return Math.hypot((x / 100) * 105, ((e.pos!.y - 50) / 100) * 68);
    }),
    chances: shotEv.reduce((m, e) => { const k = e.shot!.chance; m[k] ??= [0, 0]; m[k][0]++; m[k][1] += e.shot!.xg; return m; }, {} as Record<string, [number, number]>),
    // Events in the attacking box (x within 16.5 m of goal, central 40 m), by kind.
    boxEv: r.events.reduce((m, e) => {
      if (!e.pos) return m;
      const att = e.kind === 'tackle' || e.kind === 'interception' || e.kind === 'penalty' ? 1 - e.team : e.team;
      const x = att === 0 ? e.pos.x : 100 - e.pos.x;
      if (x > 84.3 && Math.abs(e.pos.y - 50) < 29.6) m[e.kind] = (m[e.kind] ?? 0) + 1;
      return m;
    }, {} as Record<string, number>),
    firstScorer: r.events.find((e) => e.kind === 'goal')?.team ?? -1,
  };
}

if (!isMainThread) {
  for (const j of workerData.jobs as Job[]) parentPort!.postMessage(runJob(j));
} else {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const outFile = outAt >= 0 ? args[outAt + 1] : null;
  const vAt = args.indexOf('--version');
  const onlyAt = args.indexOf('--only');
  const only = onlyAt >= 0 ? new Set(args[onlyAt + 1].split(',')) : null;
  const want = (k: Job['kind']) => !only || only.has(k);
  const nums = args.filter((a, i) => !a.startsWith('--') && (outAt < 0 || i !== outAt + 1) && (vAt < 0 || i !== vAt + 1) && (onlyAt < 0 || i !== onlyAt + 1));
  const perMatchup = Number(nums[0] ?? 24);
  const rounds = Number(nums[1] ?? 2);
  const pool = loadPool();
  const [base, favourite, ...leagueSquads] = squadsInBands(pool, [[81, 84], [85, 88], [86, 99], [84, 87], [83, 86], [82, 85], [81, 84], [80, 83]]);
  const jobs: Job[] = [];
  let seed = 1;
  // 1. tactic matchups
  const plain = buildSheet(club('Base', {}), base);
  if (want('matrix')) for (const [label, setup] of Object.entries(VARIANTS)) {
    const v = twin(buildSheet(club('Var', setup), base), 'V');
    const b = twin(plain, 'B');
    for (let i = 0; i < perMatchup; i++) {
      const flip = i % 2 === 1; // variant away on odd games
      jobs.push({ kind: 'matrix', label, home: flip ? b : v, away: flip ? v : b, seed: seed++, flip });
    }
  }
  // 1a. personnel: the same squad with players moved out of position
  const shuffles: Record<string, (xi: string[]) => string[]> = {
    'wingers <-> full backs': (xi) => { const o = [...xi]; [o[1], o[8]] = [o[8], o[1]]; [o[4], o[10]] = [o[10], o[4]]; return o; },
    'outfield reversed': (xi) => [xi[0], ...xi.slice(1).reverse()],
  };
  if (want('personnel')) for (const [label, fn] of Object.entries(shuffles)) {
    const v = twin({ ...plain, startingXI: fn(plain.startingXI) }, 'V');
    const b = twin(plain, 'B');
    for (let i = 0; i < perMatchup; i++) {
      const flip = i % 2 === 1;
      jobs.push({ kind: 'personnel', label, home: flip ? b : v, away: flip ? v : b, seed: seed++, flip });
    }
  }
  // 1c. formations: each shape against 4-3-3, identical squads, auto XI
  if (want('formation')) for (const f of Object.keys(FORMATIONS)) {
    if (f === '4-3-3') continue;
    const v = twin(buildSheet(club('Var', { formation: f }), base), 'V');
    const b = twin(plain, 'B');
    for (let i = 0; i < perMatchup; i++) {
      const flip = i % 2 === 1;
      jobs.push({ kind: 'formation', label: f, home: flip ? b : v, away: flip ? v : b, seed: seed++, flip });
    }
  }
  // 1b. underdog: the base squad against a stronger one that plays the default
  const fav = twin(buildSheet(club('Fav', {}), favourite), 'F');
  if (want('underdog')) for (const label of UNDERDOG) {
    const u = twin(buildSheet(club('Dog', label === 'default' ? {} : VARIANTS[label]), base), 'U');
    for (let i = 0; i < perMatchup; i++) {
      const flip = i % 2 === 1;
      jobs.push({ kind: 'underdog', label, home: flip ? fav : u, away: flip ? u : fav, seed: seed++, flip });
    }
  }
  // 1d. head to head: one tactic against another
  if (want('h2h')) for (const [a, b] of H2H) {
    const va = twin(buildSheet(club('A', VARIANTS[a]), base), 'A');
    const vb = twin(buildSheet(club('B', VARIANTS[b]), base), 'B');
    for (let i = 0; i < perMatchup; i++) {
      const flip = i % 2 === 1;
      jobs.push({ kind: 'h2h', label: `${a} v ${b}`, home: flip ? vb : va, away: flip ? va : vb, seed: seed++, flip });
    }
  }
  // 2. league
  const sheets = leagueSquads.map((sq, i) => buildSheet(club(`Club${i}`, LEAGUE_SETUPS[i % LEAGUE_SETUPS.length]), sq));
  if (want('league')) for (let r = 0; r < rounds; r++)
    for (let a = 0; a < sheets.length; a++)
      for (let b = 0; b < sheets.length; b++) if (a !== b) jobs.push({ kind: 'league', label: 'league', home: sheets[a], away: sheets[b], seed: seed++, flip: false });

  const n = Math.min(availableParallelism(), jobs.length);
  const rows: Row[] = [];
  const t0 = Date.now();
  await Promise.all(
    Array.from({ length: n }, (_, k) =>
      new Promise<void>((resolve, reject) => {
        const w = new Worker(new URL(import.meta.url), { workerData: { jobs: jobs.filter((_, i) => i % n === k), version: ENGINE_VERSION } });
        w.on('message', (r: Row) => rows.push(r));
        w.on('error', reject);
        w.on('exit', () => resolve());
      }),
    ),
  );

  const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
  console.log(`\nTACTIC MATCHUPS (identical squads, ${perMatchup} games each, variant vs default; home/away alternated)`);
  console.log('variant'.padEnd(32), 'W%  D%  L%   goals      shots      xG          poss  corners');
  const winPct: Record<string, number> = {};
  const table = (kind: Job['kind'], labels: string[]) => { for (const label of labels) {
    const rs = rows.filter((r) => r.kind === kind && r.label === label);
    const me = (r: Row, k: 'score' | 'shots' | 'xg' | 'poss' | 'corners') => r[k][r.flip ? 1 : 0];
    const op = (r: Row, k: 'score' | 'shots' | 'xg' | 'poss' | 'corners') => r[k][r.flip ? 0 : 1];
    const w = rs.filter((r) => me(r, 'score') > op(r, 'score')).length, d = rs.filter((r) => me(r, 'score') === op(r, 'score')).length;
    const f = (k: 'score' | 'shots' | 'xg' | 'corners', dp = 1) => `${avg(rs.map((r) => me(r, k))).toFixed(dp)}-${avg(rs.map((r) => op(r, k))).toFixed(dp)}`;
    const pct = (x: number) => String(Math.round((100 * x) / rs.length)).padStart(3);
    winPct[`${kind}:${label}`] = (100 * w) / rs.length;
    if (!rs.length) continue;
    const xs = avg(rs.map((r) => me(r, 'xg'))) / Math.max(0.01, avg(rs.map((r) => me(r, 'xg') + op(r, 'xg'))));
    xgShare[`${kind}:${label}`] = 100 * xs;
    console.log(label.padEnd(32), `${pct(w)} ${pct(d)} ${pct(rs.length - w - d)}   ${f('score').padEnd(10)} ${f('shots').padEnd(10)} ${f('xg', 2).padEnd(11)} ${avg(rs.map((r) => me(r, 'poss'))).toFixed(0).padStart(3)}%  ${f('corners').padEnd(8)} xG ${(100 * xs).toFixed(0)}%`);
  } };
  const xgShare: Record<string, number> = {};
  table('matrix', Object.keys(VARIANTS));
  const formations = Object.keys(FORMATIONS).filter((f) => f !== '4-3-3');
  console.log(`\nFORMATIONS (identical squads, auto XI, each shape vs 4-3-3)`);
  table('formation', formations);
  console.log(`\nOUT OF POSITION (same squad, players moved, vs itself in position)`);
  table('personnel', ['wingers <-> full backs', 'outfield reversed']);
  const avgOvr = (sq: PoolRow[]) => (sq.slice(0, 15).reduce((a, p) => a + p.overall, 0) / 15).toFixed(1);
  console.log(`\nUNDERDOG (squad ${avgOvr(base)} using each approach vs a ${avgOvr(favourite)} squad on default tactics)`);
  console.log('approach'.padEnd(32), 'W%  D%  L%   goals      shots      xG          poss  corners');
  table('underdog', UNDERDOG);
  console.log(`\nHEAD TO HEAD (identical squads, first-named side's view; judge by xG share, 40-60% = no tactic dominates)`);
  table('h2h', H2H.map(([a, b]) => `${a} v ${b}`));
  if (!want('league')) {
    console.log(`\nCPU per match ${(avg(rows.map((r) => r.cpuMs)) / 1000).toFixed(2)} s; ${rows.length} matches in ${((Date.now() - t0) / 1000).toFixed(0)} s on ${n} threads (league and scorecard skipped)`);
    process.exit(0);
  }

  const L = rows.filter((r) => r.kind === 'league');
  const per = (fn: (r: Row) => number) => avg(L.map(fn));
  const both = (k: 'shots' | 'onT' | 'corners' | 'offsides' | 'fouls' | 'yellows') => per((r) => r[k][0] + r[k][1]) / 2;
  const share = L.map((r) => Math.max(r.shots[0], r.shots[1]) / Math.max(1, r.shots[0] + r.shots[1]));
  const ratings = L.flatMap((r) => r.ratings);
  const checks: [string, number, number, number, number?][] = [
    // name, value, low, high, decimals
    ['goals per match', per((r) => r.score[0] + r.score[1]), 2.3, 3.2, 2],
    ['shots per team', both('shots'), 9, 17],
    ['on target per team', both('onT'), 3, 6],
    ['corners per team', both('corners'), 3.5, 6.5],
    ['offsides per team', both('offsides'), 1, 3],
    ['fouls per team', both('fouls'), 9, 14],
    ['yellows per team', both('yellows'), 1.2, 2.5],
    ['shots from crosses/corners %', (100 * L.reduce((s, r) => s + r.headers, 0)) / Math.max(1, L.reduce((s, r) => s + r.allShots, 0)), 12, 25, 0],
    ['most shots by one player', per((r) => r.maxPlayerShots), 3, 7],
    ['matches one side has 80%+ shots %', (100 * share.filter((s) => s >= 0.8).length) / L.length, 0, 10, 0],
    ['possession gap (pts)', per((r) => Math.abs(r.poss[0] - r.poss[1])), 6, 25, 0],
    ['avg player rating', avg(ratings), 6.6, 7.0, 2],
    ['10.0 ratings per match', per((r) => r.tens), 0, 0.15, 2],
  ];
  // Pendulum: does the side that is second-best overall ever get on top?
  const swing = L.filter((r) => {
    const lo = r.shots[0] <= r.shots[1] ? 0 : 1;
    return r.blockShots.some((b) => b[lo] > b[1 - lo]);
  }).length;
  const scoredFirst = L.filter((r) => r.firstScorer >= 0);
  const fsWin = scoredFirst.filter((r) => r.score[r.firstScorer] > r.score[1 - r.firstScorer]).length;
  const gx = L.reduce((t, r) => t + r.score[0] + r.score[1], 0) / Math.max(0.01, L.reduce((t, r) => t + r.xg[0] + r.xg[1], 0));
  const dists = L.flatMap((r) => r.shotDists);
  console.log(`\nSHOTS: average distance ${avg(dists).toFixed(1)} m (top leagues about 16-17), inside the box ${Math.round((100 * dists.filter((d) => d < 18).length) / dists.length)}% (about 60%), xG per shot ${(L.reduce((t, r) => t + r.xg[0] + r.xg[1], 0) / L.reduce((t, r) => t + r.shots[0] + r.shots[1], 0)).toFixed(3)} (about 0.10)`);
  const ch: Record<string, [number, number]> = {};
  for (const r of L) for (const [k, [n, x]] of Object.entries(r.chances)) { ch[k] ??= [0, 0]; ch[k][0] += n; ch[k][1] += x; }
  const nAll = Object.values(ch).reduce((t, v) => t + v[0], 0);
  console.log('CHANCE TYPES: ' + Object.entries(ch).sort((a, b) => b[1][0] - a[1][0]).map(([k, [n, x]]) => `${k} ${Math.round((100 * n) / nAll)}% (xG ${(x / n).toFixed(2)})`).join(', '));
  const bx: Record<string, number> = {};
  for (const r of L) for (const [k, n] of Object.entries(r.boxEv)) bx[k] = (bx[k] ?? 0) + n;
  console.log('IN THE BOX per match: ' + Object.entries(bx).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${(n / L.length).toFixed(1)}`).join(', '));
  console.log(`\nGOALS PER xG: ${gx.toFixed(2)} (1.00 = finishing and keeping cancel out on average)`);
  checks.push(['first scorer goes on to win %', (100 * fsWin) / Math.max(1, scoredFirst.length), 60, 75, 0]);
  console.log(`\nPENDULUM: second-best side out-shoots the other in some 15-min spell in ${Math.round((100 * swing) / L.length)}% of matches`);
  console.log(`\nREAL-WORLD RANGES (league of ${leagueSquads.length} drafted squads, mixed tactics, ${L.length} matches)`);
  for (const [name, v, lo, hi, dp = 1] of checks) {
    const ok = v >= lo && v <= hi;
    console.log(`${ok ? ' ok ' : 'OFF '} ${name.padEnd(36)} ${v.toFixed(dp).padStart(6)}   (real ${lo}-${hi})`);
  }
  // Scorecard: the pass marks from the engine rework plan.
  const passes = per((r) => r.passes);
  const longShare = (100 * L.reduce((t, r) => t + r.longPasses, 0)) / Math.max(1, L.reduce((t, r) => t + r.passes, 0));
  const cpu = avg(rows.map((r) => r.cpuMs));
  const tactic = Object.keys(VARIANTS).map((k) => [k, winPct[`matrix:${k}`]] as const);
  const worstTactic = tactic.reduce((a, b) => (b[1] > a[1] ? b : a));
  // Judged on chances, not wins: about a quarter of matches between level sides are drawn, so even a perfectly level shape wins only about 36%.
  const forms = formations.map((f) => [f, xgShare[`formation:${f}`]] as const);
  const formsOut = forms.filter(([, x]) => x < 40 || x > 60);
  const dog = winPct['underdog:default'];
  const over7 = (100 * L.filter((r) => r.maxPlayerShots > 7).length) / L.length;
  const card: [string, boolean, string][] = [
    ['Goals per match 2.4-3.0', inR(per((r) => r.score[0] + r.score[1]), 2.4, 3.0), per((r) => r.score[0] + r.score[1]).toFixed(2)],
    ['Shots per team 10-16', inR(both('shots'), 10, 16), both('shots').toFixed(1)],
    ['Passes per match 800-1,100', inR(passes, 800, 1100), passes.toFixed(0)],
    ['Long-ball share under 15%', longShare < 15, `${longShare.toFixed(0)}%`],
    ['Penalties per match 0.2-0.4', inR(per((r) => r.pens), 0.2, 0.4), per((r) => r.pens).toFixed(2)],
    ...(want('matrix') ? [['No tactic wins over 60% vs default', worstTactic[1] <= 60, `${worstTactic[0]} ${worstTactic[1].toFixed(0)}%`] as [string, boolean, string]] : []),
    ...(want('formation') ? [['Every formation gets 40-60% of the xG vs 4-3-3', formsOut.length === 0, formsOut.length ? formsOut.map(([f, x]) => `${f} ${x.toFixed(0)}%`).join(', ') : 'all in range'] as [string, boolean, string]] : []),
    ...(want('underdog') ? [['Underdog on default wins sometimes, under 35%', dog > 0 && dog < 35, `${dog.toFixed(0)}%`] as [string, boolean, string]] : []),
    ['CPU per match under 6 s', cpu < 6000, `${(cpu / 1000).toFixed(2)} s`],
  ];
  console.log(`\nSCORECARD (${ENGINE_VERSION}; plan pass marks; ${perMatchup} per matchup, small samples are noisy)`);
  for (const [name, ok, v] of card) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name.padEnd(50)} ${v}`);
  // Accepted as it is (Nam, 2026-12-23), so it is reported but not marked.
  console.log(`      one player over 7 shots in ${over7.toFixed(0)}% of matches`);
  console.log(`      frames per match ${avg(rows.map((r) => r.frameMB)).toFixed(1)} MB in memory (the browser builds these today)`);
  console.log(`\n${rows.length} matches in ${((Date.now() - t0) / 1000).toFixed(0)} s on ${n} threads`);
  if (outFile) {
    writeFileSync(outFile, JSON.stringify({ version: ENGINE_VERSION, perMatchup, rounds, when: new Date().toISOString(), scorecard: card, checks: checks.map(([k, v]) => [k, v]), winPct, xgShare, over7, passes, longShare, cpuMs: cpu }, null, 1));
    console.log(`saved ${outFile}`);
  }
}

function inR(v: number, lo: number, hi: number) { return v >= lo && v <= hi; }
