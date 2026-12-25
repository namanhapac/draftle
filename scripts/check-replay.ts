// Checks the replay file the browser plays: it round-trips the match, stays
// small, and a change at any minute leaves everything before it untouched.
// Usage: node --experimental-strip-types --no-warnings scripts/check-replay.ts
import { readFileSync } from 'node:fs';
import { buildSheet, type FootballerRow } from '../src/lib/engine-server/sheet.ts';
import { currentXI, availableSubs, runLive, runMatch, runToHalftime } from '../src/lib/engine-server/live.ts';
import { buildReplay, replayFile, halftimeState, replayKey, sideState, simulateReplay } from '../src/lib/engine-server/replay.ts';
import { allChanges, openInjury, type TimedChange } from '../src/lib/live-shared.ts';
import { unpackReplay, liveRatings } from '../src/lib/engine/match-view.ts';
import { buildPacing, isPenaltyView, matchCuts } from '../src/lib/engine/pacing.ts';
import { ENGINE_VERSION } from '../src/lib/engine-server/run.ts';
import { forgetAll, matchKey } from '../src/lib/engine-server/match-cache.ts';

const sql = readFileSync(new URL('../supabase/migrations/20261217100000_real_players.sql', import.meta.url), 'utf8');
const pool: FootballerRow[] = [];
const re = /^\('((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)', [^\n]*?array\[([^\]]*)\]::text\[\], '([^']*)'::jsonb, [-\d.]+, '((?:[^']|'')*)'::jsonb, (\d+), (\d+),/gm;
for (const m of sql.matchAll(re)) pool.push({ id: m[1], name: m[2], short_name: m[3], nation: m[4], roles: m[5].split(',').map((s) => s.trim().replace(/'/g, '')), attrs: JSON.parse(m[6]), form: 0, splits: null, spells: [], kit_number: null });
const NEED = ['GK', 'GK', 'LB', 'RB', 'CB', 'CB', 'CB', 'DM', 'CM', 'CM', 'CM', 'LW', 'RW', 'ST', 'ST', 'LB', 'RB', 'AM'];
const used = new Set<string>();
const squad = () => NEED.map((r) => { const p = pool.find((x) => !used.has(x.id) && x.roles[0] === r)!; used.add(p.id); return p; });
const club = (n: string) => ({ id: n, name: n, short_code: n.slice(0, 3), formation: '4-3-3', starting_xi: [], bench: [], mentality: 'balanced', tactics: {} });
// the home club is run by a person, as in a live match; the away club is a bot
const h = { ...buildSheet(club('Home'), squad()), managed: true }, a = buildSheet(club('Away'), squad());
let fails = 0;
const check = (ok: boolean, what: string) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails++; };

/** The first match, by seed, with what a check needs in it (an engine change moves which one that is). */
function matchWith(play: (seed: number) => ReturnType<typeof runMatch>, has: (m: ReturnType<typeof runMatch>) => boolean, what: string) {
  for (let s = 1; s <= 80; s++) { const x = play(s); if (has(x)) return { s, m: x }; }
  throw new Error(`no match with ${what} in 80 seeds`);
}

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
const offAtHt = m.events.filter((e) => e.kind === 'red' && e.team === 0 && e.minute <= 45).length;
check(!!r.ht && r.ht.sides[0].xi.length === 11 - offAtHt && r.ht.sides[0].talks.length > 0, 'half-time state included');

// 1b. every penalty gets its goal view, the same from the file as from the match
{
  let pens = 0, right = true;
  for (const s of [19, 34, 84]) {
    const live = runLive(h, a, s, null), file = unpackReplay(replayFile(live, ENGINE_VERSION, null));
    const kicks = file.events.filter((e) => e.shot?.chance === 'penalty');
    const views = matchCuts(file).filter(isPenaltyView), direct = matchCuts(live).filter(isPenaltyView);
    pens += kicks.length;
    right &&= views.length === kicks.length && views.every((v, i) => {
      const goal = v.end === 'goal' || v.end === 'beaten';
      return v.at < v.pen.t! + 2 && v.back > v.at && goal === (v.pen.kind === 'goal') && v.end === direct[i].end && v.at === direct[i].at && v.back === direct[i].back;
    });
  }
  check(pens > 0 && right, `penalties: ${pens} goal views, each ending as the kick did`);
}

// 2. half-time changes through runMatch give the same match as before
const ht = runLive(h, a, 7, null, true);
const xi = currentXI(ht, 0), subs = availableSubs(ht, 0);
const change = { formation: '4-4-2', xi: [...xi.slice(0, 9), subs[0], subs[1]], mentality: 'attacking', tactics: { pressing: 'high' } };
const viaHt = runLive(h, a, 7, { home: change });
const viaTimed = runMatch(h, a, 7, [{ at: 'ht', side: 'home', change }]);
check(viaHt.events.length === viaTimed.events.length && viaHt.score.join() === viaTimed.score.join(), 'half-time change as a timed change: same match');

// 3. a change at 60 minutes: everything before it the same, the rest re-simulated
// (away has a manager here: a bot would change its own plan again when the score calls for it)
const away = { ...a, managed: true };
const base = runLive(h, away, 7, null);
const at = 60 * 60;
const pre = runLive(h, away, 7, null, true); pre.runUntilTime(at); pre.runToDeadBall();
const xi60 = currentXI(pre, 1), subs60 = availableSubs(pre, 1);
const late = runMatch(h, away, 7, [{ at, side: 'away', change: { formation: '4-3-3', xi: [...xi60.slice(0, 10), subs60[0]], mentality: 'attacking', tactics: {} } }]);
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
check(unpackReplay(built).score.join() === runLive(h, a, 7, null).score.join(), 'buildReplay simulates the same match');
const one = unpackReplay(buildReplay({ home: h, away: a, seed, version: ENGINE_VERSION, changes: [], withHalftime: true }));
const whistle = m.events.find((e) => e.kind === 'halftime')!.t!;
const until = (x: { events: typeof m.events }) => JSON.stringify(x.events.filter((e) => (e.t ?? 0) <= whistle).map((e) => [e.t, e.kind, e.team, e.players]));
const lastFrame = one.frames[one.frames.length - 1][0];
check(one.firstHalfOnly && until(one) === until(m) && JSON.stringify(one.ht) === JSON.stringify(r.ht) && lastFrame > whistle && lastFrame < whistle + 10, `first-half replay: same first half, half-time state, and stops ${(lastFrame - whistle).toFixed(0)} s after the whistle`);
// the first half takes about as long to watch on its own as inside the whole match
for (const speed of ['slow', 'normal', 'fast'] as const) {
  const real = (x: typeof one, half: boolean) => { const p = buildPacing(x.events, x.frames, x.setPieces, half); let sum = 0; for (let i = 0; i + 1 < x.frames.length && x.frames[i][0] < whistle; i++) sum += (x.frames[i + 1][0] - x.frames[i][0]) / p.rate(i, speed); return sum; };
  const alone = real(one, true), whole = real(r, false);
  check(alone < whole * 1.35 && alone > whole * 0.65, `first half on ${speed}: ${alone.toFixed(0)} s on its own, ${whole.toFixed(0)} s inside the whole match`);
}

// 4. team management button: changes in either half, at any minute (in a match without injuries, which bring on subs of their own)
const calm = 11;
const at20 = 20 * 60;
const st20 = runMatch(h, a, calm, [], undefined, { stopAt: at20 });
const s20 = sideState(st20, 0, calm, false);
check(st20.currentMinute > 20 - 1e-6 && s20.xi.length === 11 && s20.available.length > 0 && s20.subsUsed === 0, `team at the next stoppage after 20' (${Math.ceil(st20.currentMinute)}')`);
const first: TimedChange = { at: at20, half: 1, side: 'home', change: { formation: '4-4-2', xi: [...s20.xi.slice(0, 10), s20.available[0]], mentality: 'defensive', tactics: { line: 'deep' } } };
const res1: (string | null)[] = [];
const sim1 = simulateReplay({ home: h, away: a, seed: calm, version: ENGINE_VERSION, changes: [first], withHalftime: true }, res1);
check(res1[0] === null, 'first-half change goes in');
check(!!sim1.ht && sim1.ht.sides[0].subsUsed === 1 && sim1.ht.sides[0].formation === '4-4-2' && sim1.ht.sides[0].mentality === 'defensive', 'half-time state shows the first-half change');
const ht1 = runToHalftime(h, a, calm, [first]);
check(JSON.stringify(halftimeState(ht1, calm)) === JSON.stringify(sim1.ht), 'half-time check run matches the replay');
// a second-half change after half-time changes, all from one list
const htCh = { home: { talk: null, xi: sim1.ht!.sides[0].xi, formation: '4-4-2', mentality: 'balanced', tactics: {} } };
const at70 = 70 * 60;
const pre70 = runMatch(h, a, calm, allChanges([first], htCh), undefined, { stopAt: at70 });
const s70 = sideState(pre70, 0, calm, false);
check(s70.subsUsed === 1 && s70.mentality === 'balanced', 'team at 70\' carries the first-half and half-time changes');
const second: TimedChange = { at: at70, half: 2, side: 'home', change: { formation: s70.formation, xi: [...s70.xi.slice(0, -1), s70.available[0]], mentality: 'attacking', tactics: {} } };
const res2: (string | null)[] = [];
const full = simulateReplay({ home: h, away: a, seed: calm, version: ENGINE_VERSION, changes: allChanges([first, second], htCh) }, res2);
check(res2.every((x) => x === null), 'every change goes in');
check(full.m.events.filter((e) => e.kind === 'sub' && e.team === 0).length === 2 && full.m.mentalityOf(0) === 'attacking', 'two subs and the late game plan');
// a stoppage-time first-half change still goes in before the half-time ones
const late1: TimedChange = { at: 45 * 60 + 30, half: 1, side: 'away', change: { formation: '4-3-3', xi: currentXI(runToHalftime(h, a, calm, []), 1), mentality: 'attacking', tactics: {} } };
const res3: (string | null)[] = [];
runMatch(h, a, calm, allChanges([late1], { away: { xi: currentXI(runToHalftime(h, a, calm, []), 1), formation: '4-3-3', mentality: 'defensive', tactics: {} } }), undefined, { results: res3 });
check(res3.every((x) => x === null), 'first-half stoppage-time change orders before half-time');
// too many subs is refused
const greedy: TimedChange = { at: at20, half: 1, side: 'home', change: { formation: '4-3-3', xi: [...s20.xi.slice(0, 5), ...s20.available.slice(0, 6)], mentality: 'balanced', tactics: {} } };
const res4: (string | null)[] = [];
runMatch(h, a, calm, [greedy], undefined, { results: res4 });
check(!!res4[0], `six subs at once refused (${res4[0]})`);

// the database hands objects back with their keys rearranged: still the same file, and the same remembered match
const shuffle = (v: unknown): unknown => (Array.isArray(v) ? v.map(shuffle) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, shuffle(x)])) : v);
const asInput = { home: h, away: a, seed: 7, version: ENGINE_VERSION, changes: allChanges([first, second], htCh) };
check(replayKey(asInput) === replayKey(shuffle(asInput) as typeof asInput) && matchKey(h, a, 7, 'x') === matchKey(shuffle(h) as typeof h, shuffle(a) as typeof a, 7, 'x'), 'names of replays and remembered matches ignore key order');

// 5. set-piece takers: the named man takes each one (the sides are the attacking team's), before and after a change
{
  const home = { ...h, takers: { penalties: h.startingXI[3], freeKicks: h.startingXI[5], cornersLeft: h.startingXI[1], cornersRight: h.startingXI[4] } };
  const from = 50 * 60;
  const wrong: string[] = [];
  const count: Record<string, number> = {};
  for (let s = 1; s <= 8; s++) {
    const at = runMatch(home, a, s, [], undefined, { stopAt: from });
    const xi = currentXI(at, 0);
    const swap = { penalties: xi[9], freeKicks: xi[8], cornersLeft: xi[4], cornersRight: xi[1] };
    const x = runMatch(home, a, s, [{ at: from, half: 2, side: 'home', change: { formation: '4-3-3', xi, mentality: 'attacking', tactics: {}, takers: swap } }]);
    for (const sp of x.setPieces) {
      if (sp.team !== 0) continue;
      const left = sp.kind === 'corner' && x.frames[x.frames.findIndex((f) => f[0] >= sp.at) - 1][2] < 34;
      const k = sp.kind === 'penalty' ? 'penalties' : sp.kind === 'freekick' ? (sp.ax > 70.5 ? 'freeKicks' : null) : left ? 'cornersLeft' : 'cornersRight';
      if (!k) continue;
      const want = (sp.at >= at.t ? swap : home.takers)[k];
      // gone off (injury, red card): the engine picks someone else
      if (!x.slotAt(want, sp.at).slot) continue;
      count[k] = (count[k] ?? 0) + 1;
      if (sp.taker !== want) wrong.push(`seed ${s} ${k} at ${Math.round(sp.at / 60)}'`);
    }
  }
  check(!wrong.length && count.freeKicks > 0 && count.cornersLeft > 0 && count.cornersRight > 0, `named takers take their set pieces ${JSON.stringify(count)} ${wrong.join(', ')}`);
  // penalties are rare
  const kicker = { ...h, takers: { penalties: h.startingXI[3] } };
  const isPen = (sp: (typeof m)['setPieces'][number]) => sp.kind === 'penalty' && sp.team === 0;
  const pens = matchWith((s) => runMatch(kicker, a, s, []), (x) => x.setPieces.some(isPen), 'a home penalty').m.setPieces.filter(isPen);
  check(pens.length > 0 && pens.every((sp) => sp.taker === h.startingXI[3]), `the named man takes the penalties (${pens.length})`);
  check(JSON.stringify(sideState(runMatch(home, a, 7, [], undefined, { stopAt: 600 }), 0, 7, false).takers) === JSON.stringify(home.takers), 'the team management panel gets the takers');
}

// 5b. injuries: a person's club gets nobody sent on for it, and whoever the manager picks goes on at that moment
{
  // one home injury, in the first half, and no red card to blur the count
  const home = (x: typeof m, kind: string) => x.events.filter((e) => e.kind === kind && e.team === 0);
  const { s, m: alone } = matchWith((s) => runMatch(h, a, s, []), (x) => home(x, 'injury').length === 1 && home(x, 'injury')[0].minute < 40 && !home(x, 'red').length, 'a first-half home injury');
  const e = openInjury(alone.events, 0)!;
  check(!!e && e.team === 0, `a home player goes down (${e?.minute}')`);
  check(!alone.events.some((x) => x.kind === 'sub' && x.team === 0), 'no substitution is ever made for a person');
  const eleven = (x: typeof alone, t: number) => [...x.byId.keys()].filter((id) => x.teamOf(id) === 0 && x.slotAt(id, t).slot).length;
  check(eleven(alone, e.t!) === 10 && eleven(alone, e.t! + 600) === 10, 'without a choice the team plays on with ten');
  const held = runMatch(h, a, s, [], undefined, { stopAt: e.t! });
  const state = sideState(held, 0, s, false);
  check(state.xi.length === 11 && state.hurt?.[0] === e.players[0] && !state.available.includes(e.players[0]), 'team management still shows his place, marked injured');
  const on: TimedChange = { at: e.t!, half: 1, side: 'home', change: { forHurt: { out: e.players[0], in: state.available[2] } } };
  const res: (string | null)[] = [];
  const with1 = runMatch(h, a, s, [on], undefined, { results: res });
  const sub = with1.events.find((x) => x.kind === 'sub' && x.team === 0);
  check(res[0] === null && sub?.t === e.t && sub?.players[0] === state.available[2] && eleven(with1, e.t!) === 11, 'the man picked comes on at once');
  check(openInjury(with1.events, 0)?.t !== e.t, 'and the match is not held for it again');
  const k = with1.frames.findIndex((f) => f[0] >= e.t!);
  let before = true;
  for (let i = 0; i < k; i++) if (alone.frames[i].some((v, c) => !Object.is(v, with1.frames[i][c]))) { before = false; break; }
  check(before, 'everything before the injury is identical');
  const later: TimedChange = { at: e.t! + 300, half: 1, side: 'home', change: { formation: '4-4-2', xi: state.xi.map((id) => (id === e.players[0] ? state.available[0] : id)), mentality: 'balanced', tactics: {} } };
  const with2 = runMatch(h, a, s, [later], undefined, { results: res });
  check(res[0] === null && eleven(with2, with2.t) === 11 && with2.formationOf(0) === '4-4-2', 'his place can still be filled later, in a new shape');
  const twice: (string | null)[] = [];
  runMatch(h, a, s, [on, on], undefined, { results: twice });
  check(!!twice[1], 'the same place is filled once');
  const bots = runMatch({ ...h, managed: false }, a, s, []);
  check(bots.events.some((x) => x.kind === 'sub' && x.team === 0 && x.t === e.t), 'a bot still replaces its own');
}

// 6. carrying on from a remembered moment gives the same match as from kick-off, through a whole live match, on every engine
const fingerprint = (m: ReturnType<typeof runMatch>) => JSON.stringify([m.events, m.score, m.flights, m.setPieces, m.slotLog, m.frames.length, [...m.frames[m.frames.length - 1]], m.frames.reduce((a, f) => a + f[1] * f[10] + f[2] * f[31], 0), m.possessionTime]);
for (const version of ['spatial-0.13', ENGINE_VERSION]) {
  forgetAll();
  const times: string[] = [];
  let same = true;
  const both = (what: string, run: (cache: boolean) => [ReturnType<typeof runMatch>, unknown]) => {
    let t = performance.now();
    const [c, cx] = run(true);
    times.push(`${what} ${Math.round(performance.now() - t)}`);
    t = performance.now();
    const [p, px] = run(false);
    times[times.length - 1] += `/${Math.round(performance.now() - t)}`;
    if (fingerprint(c) !== fingerprint(p) || JSON.stringify(cx) !== JSON.stringify(px)) { same = false; times[times.length - 1] += ' DIFFERS'; }
  };
  const sim = (changes: TimedChange[], withHalftime: boolean) => (cache: boolean): [ReturnType<typeof runMatch>, unknown] => {
    const res: (string | null)[] = [];
    const s = simulateReplay({ home: h, away: a, seed: 21, version, changes, withHalftime }, res, cache);
    return [s.m, [s.ht, res]];
  };
  const upTo = (changes: TimedChange[], stopAt: number) => (cache: boolean): [ReturnType<typeof runMatch>, unknown] => [runMatch(h, a, 21, changes, version, { stopAt, cache }), 0];
  const xiAt = (changes: TimedChange[], stopAt: number) => { const m = runMatch(h, a, 21, changes, version, { stopAt }); return { xi: currentXI(m, 0), subs: availableSubs(m, 0) }; };
  const c1At = xiAt([], 1330);
  const c1: TimedChange = { at: 1330, half: 1, side: 'home', change: { formation: '4-3-3', xi: [...c1At.xi.slice(0, 10), c1At.subs[0]], mentality: 'attacking', tactics: { tempo: 'fast' }, takers: { cornersLeft: c1At.xi[8], cornersRight: c1At.xi[8], freeKicks: c1At.xi[7] } } };
  both('kick-off', sim([], true));
  both('open at 22', upTo([], 1330));
  both('change at 22', sim([c1], true));
  both('half-time check', (cache) => [runToHalftime(h, a, 21, [c1], version, cache), 0]);
  const htC = { home: { xi: currentXI(runToHalftime(h, a, 21, [c1], version), 0), formation: '4-4-2', mentality: 'balanced', tactics: { tempo: 'slow' } } };
  both('second half', sim(allChanges([c1], htC), false));
  both('open at 70', upTo(allChanges([c1], htC), at70));
  const c2At = xiAt(allChanges([c1], htC), at70);
  const c2: TimedChange = { at: at70, half: 2, side: 'home', change: { formation: '4-4-2', xi: [...c2At.xi.slice(0, 9), c2At.subs[0], c2At.xi[10]], mentality: 'defensive', tactics: {} } };
  const bad: TimedChange = { at: at70, half: 2, side: 'away', change: { xi: [], mentality: 'defensive', tactics: {} } };
  both('refused change', sim(allChanges([c1, bad], htC), false));
  both('change at 70', sim(allChanges([c1, c2], htC), false));
  both('same again', sim(allChanges([c1, c2], htC), false));
  check(same, `${version}: remembered and from kick-off give the same match (ms, remembered/from kick-off: ${times.join(', ')})`);
}

if (fails) { console.log(`${fails} check(s) failed`); process.exit(1); }
console.log('all checks passed');
