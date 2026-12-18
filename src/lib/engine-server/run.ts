// Server-side match runner. Same inputs (sheets + seed + engine version) always
// give the same match, so only these and the event ledger are stored; the
// pitch viewer re-runs the engine from them to draw frames.
import { SpatialMatch } from '../engine/spatial.ts';
import { playerLines, teamStats } from '../engine/stats.ts';
import type { Match } from '../engine/engine.ts';
import type { TeamSheet } from '../engine/types.ts';

/** Bump when engine changes would change results for the same seed. */
export const ENGINE_VERSION = 'spatial-0.5';

/**
 * Older versions whose stored matches still replay identically. 0.5 added
 * player roles (neutral when absent) and changed only the 4-2-3-1 shape.
 */
export function replayable(version: string, formations: string[]): boolean {
  if (version === ENGINE_VERSION) return true;
  return version === 'spatial-0.4' && !formations.includes('4-2-3-1');
}

export function newSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

export function simulate(home: TeamSheet, away: TeamSheet, seed: number) {
  const m = new SpatialMatch(structuredClone(home), structuredClone(away), { seed, homeAdvantage: true, autoSubs: true }).run();
  // stats.ts is typed against the old engine's Match but only reads the
  // shared ledger API, which SpatialMatch implements too
  const asLedger = m as unknown as Match;
  const commentaryFree = m.events.map((e) => ({ ...e, text: undefined }));
  return {
    score: [m.score[0], m.score[1]] as [number, number],
    events: commentaryFree,
    stats: teamStats(asLedger),
    playerLines: playerLines(asLedger),
  };
}
