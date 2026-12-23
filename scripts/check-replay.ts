// Checks the replay file the browser plays: it round-trips the match, stays
// small, and a change at any minute leaves everything before it untouched.
// Usage: node --experimental-strip-types --no-warnings scripts/check-replay.ts
import { readFileSync } from 'node:fs';
import { buildSheet, type FootballerRow } from '../src/lib/engine-server/sheet.ts';
import { currentXI, availableSubs, runLive, runMatch, runToHalftime } from '../src/lib/engine-server/live.ts';
import { buildReplay, replayFile, halftimeState, sideState, simulateReplay } from '../src/lib/engine-server/replay.ts';
import { allChanges, type TimedChange } from '../src/lib/live-shared.ts';
import { unpackReplay, liveRatings } from '../src/lib/engine/match-view.ts';
import { buildPacing } from '../src/lib/engine/pacing.ts';
import { ENGINE_VERSION } from '../src/lib/engine-server/run.ts';

const sql = readFileSync(new URL('../supabase/migrations/20261217100000_real_players.sql', import.meta.url), 'utf8');
const pool: FootballerRow[] = [];
const re = /^\('((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', [^\n]*?array\[([^\]]*)\]::text\[\], '([^']*)'::jsonb, [-\d.]+, '((?:[^']|'')*)'::jsonb, (\d+), (\d+),/gm;
for (const m of sql.matchAll(re)) pool.push({ id: m[1], name: m[2], short_name: m[3], nation: m[4], roles: m[5].split(',').map((s) => s.trim().replace(/'/g, '')), attrs: JSON.parse(m[6]), form: 0, splits: null, spells: [], kit_number: null });
const NEED = ['GK', 'GK', 'LB', 'RB', 'CB', 'CB', 'CB', 'DM', 'CM', 'CM', 'CM', 'LW', 'RW', 'ST', 'ST', 'LB', 'RB', 'AM'];
const used = new Set<string>();
const squad = () => NEED.map((r) => { const p = pool.find((x) => !used.has(x.id) && x.roles[0] === r)!; used.add(p.id); return p; });
const club = (n: string) => ({ id: n, name: n, short_code: n.slice(0, 3), formation: '4-3-3', starting_xi: [], bench: [], mentality: 'balanced', tactics: {} });
const h = buildSheet(club('Home'), squad()), a = buildSheet(club('Away'), squad());
let fails = 0;
const check = (ok: boolean, what: string) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails++; };

// 1. round trip
const seed = 11;
let t0 = performance.now();
const m = runLive(h, a, seed, null);
const simMs = performance.now() - t0;
t0 = performance.now();
const file = replayFile(m, ENGINE_VERSION, halftimeState(runLive(h, a, seed, null, true), seed));
const packMs = performance.now() - t0;
t0 = performance.now();
const r = unpackReplay(file);
const unpackMs = performance.now() - t0;
t0 = performance.now();
buildPacing(r.events, r.frames, r.setPieces);
const paceMs = performance.now() - t0;
console.log(`sim ${simMs.toFixed(0)} ms, pack ${packMs.toFixed(0)} ms, unpack ${unpackMs.toFixed(0)} ms, pacing ${paceMs.toFixed(0)} ms, file ${(file.length / 1024).toFixed(0)} KB, ${r.frames.length} frames`);
check(file.length < 1024 * 1024, 'replay file under 1 MB');
check(r.frames.length === m.frames.length && r.score.join() === m.score.join() && r.events.length === m.events.length, 'same frames, score and events');
let worst = 0, nanOk = true;
for (let i = 0; i < m.frames.length; i++) for (let c = 0; c < m.frameStride; c++) {
  const x = m.frames[i][c], y = r.frames[i][c];
  if (Number.isNaN(x) !== Number.isNaN(y)) nanOk = false;
  else if (!Number.isNaN(x)) worst = Math.max(worst, Math.abs(x - y) * (c === 7 ? 0 : 1));
}
check(nanOk && worst <= 0.051, `positions within 5 cm (worst ${(worst * 100).toFixed(1)} cm), players off the pitch kept`);
check(r.frames.every((f, i) => f[0] === m.frames[i][0]), 'frame times exact (pacing and the shared clock read them)');
const p1 = buildPacing(m.events, m.frames, m.setPieces), p2 = buildPacing(r.events, r.frames, r.setPieces);
let rateDiff = 0;
for (let i = 0; i < m.frames.length; i += 50) rateDiff = Math.max(rateDiff, Math.abs(p1.rate(i, 'normal') - p2.rate(i, 'normal')) / p1.rate(i, 'normal'));
check(rateDiff < 0.01, `pacing the same from the replay (worst ${(rateDiff * 100).toFixed(2)}%)`);
const lr1 = liveRatings(m, 3000), lr2 = liveRatings(r, 3000);
check([...lr1].every(([id, v]) => lr2.get(id) === v), 'live ratings the same from the replay');
check(!!r.ht && r.ht.sides[0].xi.length === 11 && r.ht.sides[0].talks.length > 0, 'half-time state included');

// 2. half-time changes through runMatch give the same match as before
const ht = runLive(h, a, 7, null, true);
const xi = currentXI(ht, 0), subs = availableSubs(ht, 0);
const change = { formation: '4-4-2', xi: [...xi.slice(0, 9), subs[0], subs[1]], mentality: 'attacking', tactics: { pressing: 'high' } };
const viaHt = runLive(h, a, 7, { home: change });
const viaTimed = runMatch(h, a, 7, [{ at: 'ht', side: 'home', change }]);
check(viaHt.events.length === viaTimed.events.length && viaHt.score.join() === viaTimed.score.join(), 'half-time change as a timed change: same match');

// 3. a change at 60 minutes: everything before it the same, the rest re-simulated
const base = runLive(h, a, 7, null);
const at = 60 * 60;
const pre = runLive(h, a, 7, null, true); pre.runUntilTime(at); pre.runToDeadBall();
const xi60 = currentXI(pre, 1), subs60 = availableSubs(pre, 1);
const late = runMatch(h, a, 7, [{ at, side: 'away', change: { formation: '4-3-3', xi: [...xi60.slice(0, 10), subs60[0]], mentality: 'attacking', tactics: {} } }]);
const cut = base.frames.findIndex((f) => f[0] >= at);
let samePrefix = true;
for (let i = 0; i < cut; i++) for (let c = 0; c < base.frameStride; c++) {
  const x = base.frames[i][c], y = late.frames[i][c];
  if (!(x === y || (Number.isNaN(x) && Number.isNaN(y)))) { samePrefix = false; break; }
}
check(samePrefix, 'change at 60\': the first 60 minutes are identical');
const subAt = late.events.find((e) => e.kind === 'sub' && e.team === 1 && e.players[0] === subs60[0]);
check(!!subAt && (subAt.t ?? 0) >= at, `the sub goes in at the next stoppage (${subAt?.minute}')`);
check(late.mentalityOf(1) === 'attacking', 'the new game plan holds for the rest of the match');

const built = buildReplay({ home: h, away: a, seed: 7, version: ENGINE_VERSION, changes: [] });
check(unpackReplay(built).score.join() === base.score.join(), 'buildReplay simulates the same match');
const one = unpackReplay(buildReplay({ home: h, away: a, seed, version: ENGINE_VERSION, changes: [], withHalftime: true }));
check(one.score.join() === m.score.join() && JSON.stringify(one.ht) === JSON.stringify(r.ht), 'one-run first-half replay matches');

// 4. team management button: changes in either half, at any minute
const at20 = 20 * 60;
const st20 = runMatch(h, a, 7, [], undefined, { stopAt: at20 });
const s20 = sideState(st20, 0, 7, false);
check(st20.currentMinute > 20 - 1e-6 && s20.xi.length === 11 && s20.available.length > 0 && s20.subsUsed === 0, `team at the next stoppage after 20' (${Math.ceil(st20.currentMinute)}')`);
const first: TimedChange = { at: at20, half: 1, side: 'home', change: { formation: '4-4-2', xi: [...s20.xi.slice(0, 10), s20.available[0]], mentality: 'defensive', tactics: { line: 'deep' } } };
const res1: (string | null)[] = [];
const sim1 = simulateReplay({ home: h, away: a, seed: 7, version: ENGINE_VERSION, changes: [first], withHalftime: true }, res1);
check(res1[0] === null, 'first-half change goes in');
check(!!sim1.ht && sim1.ht.sides[0].subsUsed === 1 && sim1.ht.sides[0].formation === '4-4-2' && sim1.ht.sides[0].mentality === 'defensive', 'half-time state shows the first-half change');
const ht1 = runToHalftime(h, a, 7, [first]);
check(JSON.stringify(halftimeState(ht1, 7)) === JSON.stringify(sim1.ht), 'half-time check run matches the replay');
// a second-half change after half-time changes, all from one list
const htCh = { home: { talk: null, xi: sim1.ht!.sides[0].xi, formation: '4-4-2', mentality: 'balanced', tactics: {} } };
const at70 = 70 * 60;
const pre70 = runMatch(h, a, 7, allChanges([first], htCh), undefined, { stopAt: at70 });
const s70 = sideState(pre70, 0, 7, false);
check(s70.subsUsed === 1 && s70.mentality === 'balanced', 'team at 70\' carries the first-half and half-time changes');
const second: TimedChange = { at: at70, half: 2, side: 'home', change: { formation: s70.formation, xi: [...s70.xi.slice(0, 10), s70.available[0]], mentality: 'attacking', tactics: {} } };
const res2: (string | null)[] = [];
const full = simulateReplay({ home: h, away: a, seed: 7, version: ENGINE_VERSION, changes: allChanges([first, second], htCh) }, res2);
check(res2.every((x) => x === null), 'every change goes in');
check(full.m.events.filter((e) => e.kind === 'sub' && e.team === 0).length === 2 && full.m.mentalityOf(0) === 'attacking', 'two subs and the late game plan');
// a stoppage-time first-half change still goes in before the half-time ones
const late1: TimedChange = { at: 45 * 60 + 30, half: 1, side: 'away', change: { formation: '4-3-3', xi: currentXI(runToHalftime(h, a, 7, []), 1), mentality: 'attacking', tactics: {} } };
const res3: (string | null)[] = [];
runMatch(h, a, 7, allChanges([late1], { away: { xi: currentXI(runToHalftime(h, a, 7, []), 1), formation: '4-3-3', mentality: 'defensive', tactics: {} } }), undefined, { results: res3 });
check(res3.every((x) => x === null), 'first-half stoppage-time change orders before half-time');
// too many subs is refused
const greedy: TimedChange = { at: at20, half: 1, side: 'home', change: { formation: '4-3-3', xi: [...s20.xi.slice(0, 5), ...s20.available.slice(0, 6)], mentality: 'balanced', tactics: {} } };
const res4: (string | null)[] = [];
runMatch(h, a, 7, [greedy], undefined, { results: res4 });
check(!!res4[0], `six subs at once refused (${res4[0]})`);

if (fails) { console.log(`${fails} check(s) failed`); process.exit(1); }
console.log('all checks passed');
