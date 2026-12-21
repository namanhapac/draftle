// Builds the replay file the browser plays back (see engine/match-view.ts).
// Simulating happens only here, on the server.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { SPATIAL, type SpatialMatch } from '../engine/spatial.ts';
import { talkOptions } from '../engine/talks.ts';
import { packReplay, type HalftimeSide, type HalftimeState } from '../engine/match-view.ts';
import type { TeamSheet } from '../engine/types.ts';
import type { TimedChange } from '../live-shared.ts';
import { availableSubs, currentXI, runLive, runMatch } from './live.ts';

/** Bump when the replay file changes shape, so stored files are rebuilt. */
export const REPLAY_FORMAT = 2;

export interface ReplayInput {
  home: TeamSheet;
  away: TeamSheet;
  seed: number;
  version: string;
  changes: TimedChange[];
  /** Add the half-time state (squads, subs left, talk lines) for a live match's first half. */
  withHalftime?: boolean;
}

/** Stable name for a replay: same inputs, same file. */
export function replayKey(r: ReplayInput): string {
  const h = createHash('sha256')
    .update(JSON.stringify([REPLAY_FORMAT, r.version, r.seed, r.changes, !!r.withHalftime, r.home.name, r.away.name]))
    .digest('hex');
  return h.slice(0, 20);
}

/** The match a replay shows, simulated from its inputs. */
export function simulateReplay(r: ReplayInput): SpatialMatch {
  return runMatch(r.home, r.away, r.seed, r.changes, r.version);
}

/** Simulates (unless the match is given) and packs the replay file. */
export function buildReplay(r: ReplayInput, match?: SpatialMatch): Uint8Array {
  if (r.withHalftime && !match && !r.changes.length) {
    // one run: stop at the whistle to read the half-time state, then play on
    const m = runLive(r.home, r.away, r.seed, null, true, r.version);
    const ht = halftimeState(m, r.seed);
    return replayFile(m.run(), r.version, ht);
  }
  const m = match ?? simulateReplay(r);
  const ht = r.withHalftime ? halftimeState(runLive(r.home, r.away, r.seed, null, true, r.version), r.seed) : null;
  return replayFile(m, r.version, ht);
}

/** Packs a simulated match. */
export function replayFile(m: SpatialMatch, version: string, ht: HalftimeState | null = null): Uint8Array {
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
  }, m.frames, m.frameStride, (b) => new Uint8Array(gzipSync(b, { level: 6 })));
}

/** What the half-time screen needs, read from a match stopped at the whistle. */
export function halftimeState(ht: SpatialMatch, seed: number): HalftimeState {
  const side = (team: 0 | 1): HalftimeSide => {
    const tac = ht.tacticsOf(team);
    const xi = currentXI(ht, team);
    const talks = talkOptions(ht.teams[team].philosophy, seed, team).map((o) => {
      const fx = ht.talkEffect(team, o.id);
      return { id: o.id, text: o.text, own: o.own, lift: fx?.lift ?? 0, players: Object.fromEntries(fx?.players ?? []) };
    });
    return {
      formation: ht.formationOf(team),
      xi,
      duties: xi.map((id) => ht.states.get(id)?.duty ?? ''),
      mentality: ht.mentalityOf(team),
      tactics: { pressing: tac.pressing, tempo: tac.tempo, width: tac.width, line: tac.line },
      available: availableSubs(ht, team),
      subsUsed: Math.min(SPATIAL.maxSubs, ht.events.filter((e) => e.kind === 'sub' && e.team === team).length),
      talks,
    };
  };
  return { score: [ht.score[0], ht.score[1]], sides: [side(0), side(1)] };
}
