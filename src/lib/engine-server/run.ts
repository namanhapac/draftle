// Server-side match runner. Same inputs (sheets + seed + engine version) always
// give the same match, so only these and the event ledger are stored; the
// pitch viewer re-runs the engine from them to draw frames.
import { SpatialMatch } from '../engine/spatial.ts';
import { playerLines, teamStats } from '../engine/stats.ts';
import type { Match } from '../engine/engine.ts';
import type { TeamSheet } from '../engine/types.ts';

/** Bump when engine changes would change results for the same seed. */
export const ENGINE_VERSION = 'spatial-0.23';

/**
 * The next engine, for staff to try in games marked test_engine (see engine-for.ts).
 * The same as the live one while there is nothing new to try, with the
 * setting hidden (TEST_ENGINE_OPEN in lib/test-engine.ts).
 */
export const TEST_ENGINE_VERSION: string = ENGINE_VERSION;

/** Live matches that kicked off before live_matches.engine_version existed ran on this. */
export const UNMARKED_LIVE_ENGINE = 'spatial-0.13';

/**
 * Engine options that recreate a stored match: 0.11 lined up set pieces the old way; 0.11 and 0.12 had
 * no tactic trade-offs; up to 0.13 the ball's outcome was drawn at the kick (0.14 has a physical ball);
 * up to 0.14 players off the ball took formula positions (0.15: every player decides); up to 0.15
 * tactics barely changed how much of the ball a side had, and up to 0.16 neither did the players' skill;
 * up to 0.17 midfield gave the ball away too soon, a deep side didn't protect its goal and keepers wandered;
 * up to 0.18 players had no good foot or traits, every foul stopped play and bots ignored the score;
 * up to 0.19 a half could end with an attacking free kick waiting to be taken;
 * up to 0.20 the taker of a free kick or throw-in could carry the ball off;
 * up to 0.21 the engine replaced a person's injured players, and an absent manager's tired ones;
 * up to 0.22 good and poor finishers scored too much alike, and misses could fly absurdly wide.
 * No version means the live one.
 */
export function versionOpts(v: string | undefined): { setPieces: 1 | 2; tactics: 1 | 2; ball: 1 | 2; brain: 1 | 2 | 3 | 4 | 5 | 6 | 7; whistle: 1 | 2; restarts: 1 | 2; injuries: 1 | 2 } {
  const version = v ?? ENGINE_VERSION;
  const old = version === 'spatial-0.11' || version === 'spatial-0.12';
  const drawnBall = old || version === 'spatial-0.13';
  const formulaShape = drawnBall || version === 'spatial-0.14';
  const before16 = formulaShape || version === 'spatial-0.15';
  const before17 = before16 || version === 'spatial-0.16';
  const before18 = before17 || version === 'spatial-0.17';
  const before19 = before18 || version === 'spatial-0.18';
  const before20 = before19 || version === 'spatial-0.19';
  const before21 = before20 || version === 'spatial-0.20';
  const before22 = before21 || version === 'spatial-0.21';
  const before23 = before22 || version === 'spatial-0.22';
  return { setPieces: version === 'spatial-0.11' ? 1 : 2, tactics: old ? 1 : 2, ball: drawnBall ? 1 : 2, brain: formulaShape ? 1 : before16 ? 2 : before17 ? 3 : before18 ? 4 : before19 ? 5 : before23 ? 6 : 7, whistle: before20 ? 1 : 2, restarts: before21 ? 1 : 2, injuries: before22 ? 1 : 2 };
}

/**
 * Older versions whose stored matches still replay identically. 0.6 reworked
 * transitions, shooting and pressing, so earlier matches show as results only.
 * 0.11 replays with the old set-piece layout, 0.11 and 0.12 without the
 * tactic trade-offs, 0.13 without the physical ball and the decision model
 * (versionOpts). Staff test matches on 0.15 from before it went live can
 * rebuild differently from their stored result.
 */
export function replayable(version: string, formations: string[]): boolean {
  void formations;
  return version === ENGINE_VERSION || version === 'spatial-0.22' || version === 'spatial-0.21' || version === 'spatial-0.20' || version === 'spatial-0.19' || version === 'spatial-0.18' || version === 'spatial-0.17' || version === 'spatial-0.16' || version === 'spatial-0.15' || version === 'spatial-0.13' || version === 'spatial-0.12' || version === 'spatial-0.11';
}

export function newSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

export function simulate(home: TeamSheet, away: TeamSheet, seed: number) {
  return simulateWithMatch(home, away, seed).result;
}

/** simulate(), plus the engine's match object (frames, ball flights) for measuring. */
export function simulateWithMatch(home: TeamSheet, away: TeamSheet, seed: number, version = ENGINE_VERSION) {
  const m = openMatch(home, away, seed, version).run();
  return { match: m, result: resultOfRun(m) };
}

/** The same match as simulateWithMatch(), not played yet: for playing it a half at a time. */
export function openMatch(home: TeamSheet, away: TeamSheet, seed: number, version = ENGINE_VERSION) {
  return new SpatialMatch(structuredClone(home), structuredClone(away), { seed, homeAdvantage: true, autoSubs: true, ...versionOpts(version) });
}

export function resultOfRun(m: SpatialMatch) {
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
