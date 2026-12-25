// Builds the replay file the browser plays back (see engine/match-view.ts).
// Simulating happens only here, on the server.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { SPATIAL, type SpatialMatch } from '../engine/spatial.ts';
import { talkOptions } from '../engine/talks.ts';
import { packReplay, type HalftimeSide, type HalftimeState } from '../engine/match-view.ts';
import type { TeamSheet } from '../engine/types.ts';
import type { TimedChange } from '../live-shared.ts';
import { availableSubs, currentXI, runMatch } from './live.ts';
import { matchKey, stableJson } from './match-cache.ts';

/** Bump when the replay file changes shape, so stored files are rebuilt. */
export const REPLAY_FORMAT = 3;

export interface ReplayInput {
  home: TeamSheet;
  away: TeamSheet;
  seed: number;
  version: string;
  changes: TimedChange[];
  /** A live match's first half: stops just after the whistle, and adds the half-time state (squads, subs left, talk lines). */
  withHalftime?: boolean;
}

/** Stable name for a replay: same inputs, same file. */
export function replayKey(r: ReplayInput): string {
  const h = createHash('sha256')
    .update(stableJson([REPLAY_FORMAT, r.version, r.seed, r.changes, !!r.withHalftime, r.home.name, r.away.name]))
    .digest('hex');
  return h.slice(0, 20);
}

/** A simulated replay: the match, and the half-time state when the replay carries it. */
export interface Simulated { m: SpatialMatch; ht: HalftimeState | null }

/**
 * The match a replay shows, simulated from its inputs in one run (the half-time
 * state is read at the whistle on the way). results gets each change's outcome.
 */
export function simulateReplay(r: ReplayInput, results?: (string | null)[], cache = false): Simulated {
  let ht: HalftimeState | null = null;
  const m = runMatch(r.home, r.away, r.seed, r.changes, r.version, {
    results,
    cache,
    untilHalftime: r.withHalftime,
    onHalftime: r.withHalftime ? (at) => { ht = halftimeState(at, r.seed); } : undefined,
  });
  // the clock stops at the whistle: a few seconds more, so the replay reaches it
  if (r.withHalftime) m.runUntilTime(m.t + 5);
  return { m, ht };
}

// Second halves played out while a manager is still at the half-time screen, so pressing Ready
// doesn't wait for one. Only in this server's memory: without it the match is simulated as usual.
// One per match (the last changes tried), so matches at half-time together don't push each other out.
const PREPARED = 8;
const prepared = new Map<string, { match: string; sim: Simulated; file: Uint8Array }>();
const preparedKey = (r: ReplayInput) => createHash('sha256').update(stableJson(r)).digest('hex');

/** Plays the match out for these inputs and keeps it, with its replay file, for takePrepared. */
export function prepareReplay(r: ReplayInput) {
  const key = preparedKey(r);
  if (prepared.has(key)) return;
  const sim = simulateReplay(r, undefined, true);
  const match = matchKey(r.home, r.away, r.seed, r.version);
  for (const [k, p] of prepared) if (p.match === match) prepared.delete(k);
  prepared.set(key, { match, sim, file: replayFile(sim.m, r.version, r.withHalftime ? sim.ht : null, r.withHalftime) });
  while (prepared.size > PREPARED) prepared.delete(prepared.keys().next().value!);
}

export function takePrepared(r: ReplayInput) {
  const key = preparedKey(r);
  const p = prepared.get(key);
  prepared.delete(key);
  return p ?? null;
}

/** Simulates (unless already done) and packs the replay file. */
export function buildReplay(r: ReplayInput, sim?: Simulated): Uint8Array {
  const s = sim ?? simulateReplay(r);
  return replayFile(s.m, r.version, r.withHalftime ? s.ht : null, r.withHalftime);
}

/** Packs a simulated match. */
export function replayFile(m: SpatialMatch, version: string, ht: HalftimeState | null = null, half = false): Uint8Array {
  return packReplay({
    engine: version,
    teams: m.teams,
    roster: m.roster,
    events: m.events.map((e) => ({ ...e, text: undefined })),
    flights: m.flights,
    setPieces: m.setPieces,
    score: [m.score[0], m.score[1]],
    formations: [m.formationOf(0), m.formationOf(1)],
    keepers: [m.keeperOf(0), m.keeperOf(1)],
    slotLog: m.slotLog,
    formationLog: m.formationLog,
    ht,
    half,
  }, m.frames, m.frameStride, (b) => new Uint8Array(gzipSync(b, { level: 6 })));
}

/** What the half-time screen needs, read from a match stopped at the whistle. */
export function halftimeState(ht: SpatialMatch, seed: number): HalftimeState {
  const side = (team: 0 | 1) => sideState(ht, team, seed, true);
  return { score: [ht.score[0], ht.score[1]], sides: [side(0), side(1)] };
}

/** One side's team as it stands (shape, XI, roles, plan, who can come on), with team talk lines at half-time. */
export function sideState(ht: SpatialMatch, team: 0 | 1, seed: number, withTalks: boolean): HalftimeSide {
  const tac = ht.tacticsOf(team);
  const xi = currentXI(ht, team);
  const talks = !withTalks ? [] : talkOptions(ht.teams[team].philosophy, seed, team).map((o) => {
    const fx = ht.talkEffect(team, o.id);
    return { id: o.id, text: o.text, own: o.own, lift: fx?.lift ?? 0, players: Object.fromEntries(fx?.players ?? []) };
  });
  return {
    formation: ht.formationOf(team),
    xi,
    duties: xi.map((id) => (ht.hurtOf(team).find((h) => h.id === id) ?? ht.states.get(id))?.duty ?? ''),
    mentality: ht.mentalityOf(team),
    tactics: { pressing: tac.pressing, tempo: tac.tempo, width: tac.width, line: tac.line },
    takers: ht.takersOf(team),
    available: availableSubs(ht, team),
    hurt: ht.hurtOf(team).map((h) => h.id),
    subsUsed: Math.min(SPATIAL.maxSubs, ht.events.filter((e) => e.kind === 'sub' && e.team === team).length),
    talks,
  };
}
