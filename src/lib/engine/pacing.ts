// Playback pacing for the match viewer.
//
// Each speed is a fixed real-world length for the whole match, half-time
// break included. Within that budget, open play runs fastest, minor moments
// (corners, set pieces) slower, and big moments (shots, goals, cards) slowest,
// so the match always lasts the chosen time however many chances it has.

import type { MatchEvent } from './types.ts';

export type Speed = 'slow' | 'normal' | 'fast';

/** Real minutes a whole match takes at each speed. */
export const MATCH_MINUTES: Record<Speed, number> = { slow: 10, normal: 5, fast: 2 };

/** Real seconds the viewer holds on half-time. */
export const HALFTIME_HOLD = 3;

/** Real time spent per match second, relative to open play. Higher is slower. */
const WEIGHT = { dead: 0.5, open: 1, minor: 3, big: 8 };

/** Match seconds over which speed changes are blended, so playback never lurches. */
const BLEND = 2;

/** 0 open play, 1 minor moment, 2 big moment, at match time t. */
export function momentLevel(events: MatchEvent[], t: number): 0 | 1 | 2 {
  let lvl: 0 | 1 | 2 = 0;
  for (const e of events) {
    const et = e.t ?? 0;
    if (et > t + 6) break;
    const end = (e.tEnd ?? et) + 2.5;
    if (end < t) continue;
    const imp = e.kind === 'possession' ? 0 : e.kind === 'corner' ? 1 : e.shot ? Math.max(2, e.importance) : e.importance;
    if (t >= et - (e.shot ? 5 : 2.5)) lvl = Math.max(lvl, imp >= 2 ? 2 : imp >= 1 ? 1 : 0) as 0 | 1 | 2;
  }
  return lvl;
}

export interface Pacing {
  /** Moment level of each frame. */
  levels: Uint8Array;
  /** Match seconds per real second for frame i at the given speed. */
  rate(i: number, speed: Speed): number;
}

/** frames: the engine's recorded frames ([0] = match seconds, [5] = ball state, 3 = dead). */
export function buildPacing(events: MatchEvent[], frames: ArrayLike<number>[]): Pacing {
  const n = frames.length;
  const levels = new Uint8Array(n);
  const weights = new Float32Array(n);
  let units = 0;
  for (let i = 0; i < n; i++) {
    const lvl = momentLevel(events, frames[i][0]);
    levels[i] = lvl;
    weights[i] = lvl === 2 ? WEIGHT.big : lvl === 1 ? WEIGHT.minor : frames[i][5] === 3 ? WEIGHT.dead : WEIGHT.open;
  }
  // Blend weights forward and back in match time. Blending the weight (real
  // seconds per match second) keeps the total exact, unlike easing the rate.
  for (const dir of [1, -1]) {
    for (let j = 1; j < n; j++) {
      const i = dir === 1 ? j : n - 1 - j, prev = i - dir;
      const a = 1 - Math.exp(-Math.abs(frames[i][0] - frames[prev][0]) / BLEND);
      weights[i] = Math.max(weights[i], weights[prev] + (weights[i] - weights[prev]) * a);
    }
  }
  for (let i = 0; i + 1 < n; i++) units += (frames[i + 1][0] - frames[i][0]) * weights[i];
  // rate = k / weight, so real time = units / k. Pick k per speed to hit the target.
  const k = {} as Record<Speed, number>;
  for (const s of Object.keys(MATCH_MINUTES) as Speed[]) {
    k[s] = units / Math.max(10, MATCH_MINUTES[s] * 60 - HALFTIME_HOLD);
  }
  return { levels, rate: (i, speed) => k[speed] / (weights[i] || WEIGHT.open) };
}
