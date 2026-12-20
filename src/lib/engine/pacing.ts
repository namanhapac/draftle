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

/** Real time spent per match second, relative to open play. Higher is slower.
 * A big chance (a goal, a penalty or a shot worth 0.15 xG or more) slows right
 * down from the start of the move that makes it, so the build-up can be
 * followed, and plays the shot itself close to real time. */
const WEIGHT = { dead: 0.6, open: 1, minor: 2, shot: 4, buildUp: 12, bigChance: 32 };

/** Real seconds over which speed changes are blended, so playback never lurches:
 * a longer run-in that eases down before a chance, a shorter one back up after. */
const EASE_IN = 2.0;
const EASE_OUT = 1.2;

/** Match seconds of build-up shown before a big chance: from when the attacking
 * side won the ball, but at least BUILD_MIN and at most BUILD_MAX. */
const BUILD_MIN = 10;
const BUILD_MAX = 22;

export const isBigChance = (e: MatchEvent) =>
  !!e.shot && (e.shot.outcome === 'goal' || e.shot.chance === 'penalty' || e.shot.xg >= 0.15);

/** 0 open play, 1 minor moment, 2 shot, at match time t (big chances are marked in buildPacing). */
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
  /** Moment level of each frame: 0 open play, 1 minor, 2 shot, 3 big-chance build-up, 4 the big chance itself. */
  levels: Uint8Array;
  /** Match seconds per real second for frame i at the given speed. */
  rate(i: number, speed: Speed): number;
}

/** frames: the engine's recorded frames ([0] = match seconds, [5] = ball state, 3 = dead). */
export function buildPacing(events: MatchEvent[], frames: ArrayLike<number>[]): Pacing {
  const n = frames.length;
  const levels = new Uint8Array(n);
  const raw = new Float32Array(n);
  let rawUnits = 0;
  for (let i = 0; i < n; i++) {
    const lvl = momentLevel(events, frames[i][0]);
    levels[i] = lvl;
    raw[i] = lvl === 2 ? WEIGHT.shot : lvl === 1 ? WEIGHT.minor : frames[i][5] === 3 ? WEIGHT.dead : WEIGHT.open;
  }
  // Big chances: the move that builds them, then the shot.
  const at = (t: number) => {
    let lo = 0, hi = n - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (frames[mid][0] <= t) lo = mid; else hi = mid - 1; }
    return lo;
  };
  for (const e of events) {
    if (!isBigChance(e) || e.t == null) continue;
    const shotAt = at(e.t);
    let j = shotAt;
    while (j > 0 && frames[j - 1][6] === e.team && e.t - frames[j - 1][0] <= BUILD_MAX) j--;
    const from = Math.min(e.t - BUILD_MIN, Math.max(frames[j][0], e.t - BUILD_MAX));
    const shotFrom = e.t - 2.5, to = (e.tEnd ?? e.t) + 2.5;
    for (let i = at(from); i < n && frames[i][0] <= to; i++) {
      const t = frames[i][0];
      const [lvl, w] = t >= shotFrom ? [4, WEIGHT.bigChance] : [3, WEIGHT.buildUp];
      if (w > raw[i]) { raw[i] = w; levels[i] = Math.max(levels[i], lvl); }
    }
  }
  for (let i = 1; i < n; i++) rawUnits += (frames[i][0] - frames[i - 1][0]) * raw[i - 1];
  const speeds = Object.keys(MATCH_MINUTES) as Speed[];
  const budget = (s: Speed) => Math.max(10, MATCH_MINUTES[s] * 60 - HALFTIME_HOLD);
  const k = {} as Record<Speed, number>;
  const weights = {} as Record<Speed, Float32Array>;
  for (const s of speeds) {
    // Blend weights forward and back. The blend spans a set number of real
    // seconds (so more match time at higher speeds), and it blends the weight
    // (real seconds per match second), which keeps the total length exact.
    const k0 = rawUnits / budget(s);
    const w = Float32Array.from(raw);
    for (const dir of [1, -1]) {
      const ease = dir === 1 ? EASE_OUT : EASE_IN;
      for (let j = 1; j < n; j++) {
        const i = dir === 1 ? j : n - 1 - j, prev = i - dir;
        const span = ease * k0 / w[prev]; // match seconds covered by `ease` real seconds here
        const a = 1 - Math.exp(-Math.abs(frames[i][0] - frames[prev][0]) / span);
        w[i] = Math.max(w[i], w[prev] + (w[i] - w[prev]) * a);
      }
    }
    let units = 0;
    for (let i = 0; i + 1 < n; i++) units += (frames[i + 1][0] - frames[i][0]) * w[i];
    k[s] = units / budget(s);
    weights[s] = w;
  }
  return { levels, rate: (i, speed) => k[speed] / (weights[speed][i] || WEIGHT.open) };
}
