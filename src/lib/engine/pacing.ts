// Playback pacing for the match viewer.
//
// Each speed is a fixed real-world length for the whole match, half-time
// break included. Within that budget, open play runs fastest, minor moments
// (corners, set pieces) slower, and big moments (shots, goals, cards) slowest,
// so the match always lasts the chosen time however many chances it has.

import type { MatchEvent } from './types.ts';
import type { SetPiece } from './spatial.ts';
import type { MatchView } from './match-view.ts';
import { penaltyViews, type PenaltyView } from './penalty-view.ts';

export type Speed = 'slow' | 'normal' | 'fast';

/** Real minutes a whole match takes at each speed (Fast can run a little over: see MAX_OPEN_RATE). */
export const MATCH_MINUTES: Record<Speed, number> = { slow: 10, normal: 5, fast: 3 };

/** Real seconds the viewer holds on half-time. */
export const HALFTIME_HOLD = 3;

/** Real time spent per match second, relative to open play. Higher is slower.
 * A big chance (a goal or a shot worth 0.15 xG or more, penalties aside) slows right
 * down from the start of the move that makes it, so the build-up can be
 * followed, and plays the shot itself close to real time (BIG_CHANCE_RATE). */
const WEIGHT = { dead: 0.6, open: 1, minor: 2, shot: 4 };

/** Match seconds per real second for big chances, the same at every speed:
 * only the rest of the match runs faster or slower with the speed setting. */
export const BIG_CHANCE_RATE = { buildUp: 3.3, shot: 1.3, strike: 0.8 };

/** Match seconds before and after a big-chance shot that play at BIG_CHANCE_RATE.strike. */
const STRIKE = [0.25, 0.35];

/** Open play never runs faster than this. On Fast a match with many big
 * chances runs a little over its length rather than blur the rest. */
const MAX_OPEN_RATE = 150;

/** Real seconds over which speed changes are blended, so playback never lurches:
 * a longer run-in that eases down before a chance, a shorter one back up after. */
const EASE_IN = 2.0;
const EASE_OUT = 1.2;

/** Match seconds of build-up shown before a big chance: from when the attacking
 * side won the ball, but at least BUILD_MIN and at most BUILD_MAX. */
const BUILD_MIN = 10;
const BUILD_MAX = 22;

/** Set pieces as a segment of their own: real time per match second relative to
 * open play (like WEIGHT), while players walk into position and for the kick.
 * They follow the speed setting, so a match full of corners still fits Fast:
 * on Normal the set-up plays at about 7x and the kick at about 3x. There are many
 * corners and most come to nothing, so they slow down much less. */
export const SET_PIECE_WEIGHT = { setup: 5, kick: 10, cornerSetup: 2.5, cornerKick: 6 };

/** Match seconds of the set-up shown slowed before the kick (the rest of the wait runs at dead-ball pace). */
const SETUP_SHOWN = 9;

/** A set piece the viewer treats as its own segment, with the card that came with its foul. */
export interface SetPieceMoment {
  sp: SetPiece;
  /** The foul or penalty award that caused it (none for corners). */
  foul?: MatchEvent;
  card?: MatchEvent;
  /** Match seconds: banner from `from`, slowed from `slowFrom`, kick at `sp.at`, segment ends at `to`. */
  from: number; slowFrom: number; to: number;
}

/** Penalties, corners, free kicks in the attacking third or within shooting range, and any free kick that came with a card. */
export function setPieceMoments(events: MatchEvent[], setPieces: SetPiece[] | undefined): SetPieceMoment[] {
  const out: SetPieceMoment[] = [];
  for (const sp of setPieces ?? []) {
    const foul = sp.kind === 'corner' ? undefined : events.find((e) => (e.kind === 'foul' || e.kind === 'penalty') && e.t === sp.t0 && !e.advantage);
    const card = foul ? events.find((e) => (e.kind === 'yellow' || e.kind === 'red') && e.t === sp.t0 && e.players[0] === foul.players[0]) : undefined;
    if (sp.kind === 'freekick' && !sp.direct && sp.ax <= 66 && !card) continue;
    out.push({ sp, foul, card, from: sp.t0, slowFrom: Math.max(sp.t0, sp.at - SETUP_SHOWN), to: sp.at + 3 });
  }
  return out;
}

const isPenalty = (e: MatchEvent) => e.shot?.chance === 'penalty';

/** A goal or a shot worth 0.15 xG or more. Not a penalty: that is a set piece with its own segment, and nobody needs telling. */
export const isBigChance = (e: MatchEvent) =>
  !!e.shot && !isPenalty(e) && (e.shot.outcome === 'goal' || e.shot.xg >= 0.15);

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
  /** Moment level of each frame: 0 open play, 1 minor, 2 shot (or a penalty kick), 3 big-chance build-up, 4 the big chance itself. */
  levels: Uint8Array;
  /** Match seconds per real second for frame i at the given speed. */
  rate(i: number, speed: Speed): number;
}

/** frames: the engine's recorded frames ([0] = match seconds, [5] = ball state, 3 = dead). */
export function buildPacing(events: MatchEvent[], frames: ArrayLike<number>[], setPieces?: SetPiece[], half = false): Pacing {
  const n = frames.length;
  const levels = new Uint8Array(n);
  const raw = new Float32Array(n);
  const fixed = new Float32Array(n); // fixed rate of big-chance frames, 0 elsewhere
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
    const pen = isPenalty(e);
    if ((!isBigChance(e) && !pen) || e.t == null) continue;
    const shotAt = at(e.t);
    let j = shotAt;
    while (j > 0 && frames[j - 1][6] === e.team && e.t - frames[j - 1][0] <= BUILD_MAX) j--;
    let from = Math.min(e.t - BUILD_MIN, Math.max(frames[j][0], e.t - BUILD_MAX));
    // From a corner, the move starts with the kick, not with everyone walking into the box.
    for (const sp of setPieces ?? []) if (sp.kind === 'corner' && sp.at <= e.t) from = Math.max(from, sp.at - 1);
    const shotFrom = e.t - 2.5, to = (e.tEnd ?? e.t) + 2.5;
    // A penalty has no move to build up: only the kick plays close to real time.
    if (pen) from = shotFrom;
    for (let i = at(from); i < n && frames[i][0] <= to; i++) {
      const t = frames[i][0];
      // The strike itself plays a touch slower than real time: a beat to see it leave the boot.
      const strike = t >= e.t - STRIKE[0] && t <= e.t + STRIKE[1];
      const [lvl, r] = t >= shotFrom ? [pen ? 2 : 4, strike ? BIG_CHANCE_RATE.strike : BIG_CHANCE_RATE.shot] : [3, BIG_CHANCE_RATE.buildUp];
      if (!fixed[i] || r < fixed[i]) { fixed[i] = r; levels[i] = Math.max(levels[i], lvl); }
    }
  }
  // Set pieces: the walk into position, then the kick (a big chance, if it is one, stays slower).
  for (const sm of setPieceMoments(events, setPieces)) {
    const corner = sm.sp.kind === 'corner';
    const setup = corner ? SET_PIECE_WEIGHT.cornerSetup : SET_PIECE_WEIGHT.setup;
    const kick = corner ? SET_PIECE_WEIGHT.cornerKick : SET_PIECE_WEIGHT.kick;
    for (let i = at(sm.slowFrom); i < n && frames[i][0] <= sm.to; i++) {
      raw[i] = Math.max(raw[i], frames[i][0] < sm.sp.at - 1 ? setup : kick);
    }
  }
  const speeds = Object.keys(MATCH_MINUTES) as Speed[];
  const budget = (s: Speed) => Math.max(10, MATCH_MINUTES[s] * 60 - HALFTIME_HOLD) / (half ? 2 : 1); // a first half on its own gets half the time
  const k = {} as Record<Speed, number>;
  const weights = {} as Record<Speed, Float32Array>;
  for (const s of speeds) {
    // Weights are real seconds per match second, in units of 1/k: rate = k / w.
    // Big-chance frames need w = k / their fixed rate, and k depends on every
    // weight, so settle k by repeating (each round shrinks the error a lot).
    let kk = 0;
    for (let i = 0; i + 1 < n; i++) kk += (frames[i + 1][0] - frames[i][0]) * raw[i];
    kk /= budget(s);
    let w = raw;
    for (let round = 0; round < 60; round++) {
      w = Float32Array.from(raw);
      for (let i = 0; i < n; i++) if (fixed[i]) w[i] = kk / fixed[i];
      // Blend weights forward and back. The blend spans a set number of real
      // seconds (so more match time at higher speeds) and only ever slows down.
      for (const dir of [1, -1]) {
        const ease = dir === 1 ? EASE_OUT : EASE_IN;
        for (let j = 1; j < n; j++) {
          const i = dir === 1 ? j : n - 1 - j, prev = i - dir;
          const span = ease * kk / w[prev]; // match seconds covered by `ease` real seconds here
          const a = 1 - Math.exp(-Math.abs(frames[i][0] - frames[prev][0]) / span);
          w[i] = Math.max(w[i], w[prev] + (w[i] - w[prev]) * a);
        }
      }
      let units = 0;
      for (let i = 0; i + 1 < n; i++) units += (frames[i + 1][0] - frames[i][0]) * w[i];
      const next = Math.min(MAX_OPEN_RATE, units / budget(s));
      const settled = Math.abs(next - kk) < 1e-4 * kk;
      kk = next;
      if (settled) break;
    }
    k[s] = kk;
    weights[s] = w;
  }
  return { levels, rate: (i, speed) => k[speed] / (weights[speed][i] || WEIGHT.open) };
}

/** Action replay of each goal from play (a penalty has its own view), shown once the ball is in the net. The match
 * clock holds while it plays (on every screen of a live match at once), so a
 * match runs a few seconds longer per goal at every speed. */
export interface GoalReplay {
  goal: MatchEvent;
  /** Match second the clock holds at while the replay plays. */
  at: number;
  /** Match seconds shown: the move from `from`, slow motion from `slowFrom` to `to`. */
  from: number; slowFrom: number; to: number;
  /** Real seconds the replay takes. */
  hold: number;
}

/** Match seconds per real second in a replay (move, slow), how much of the move it shows, and the real seconds it holds on the ball in the net (still). */
export const REPLAY = { before: 8, minBefore: 4, slowBefore: 0.7, move: 1.5, slow: 0.45, still: 1.4, gap: 2.5 };

/** One replay per goal that isn't a penalty. `htT` keeps a first-half goal's replay inside the first half. */
export function goalReplays(events: MatchEvent[], frames: ArrayLike<number>[], htT?: number | null): GoalReplay[] {
  const n = frames.length;
  if (n < 2) return [];
  const lastT = frames[n - 1][0];
  const out: GoalReplay[] = [];
  for (const g of events) {
    if (g.kind !== 'goal' || isPenalty(g) || g.t == null) continue;
    const end = g.tEnd ?? g.t;
    // the move: back to when the scoring side won the ball, within REPLAY.before seconds of the shot
    let j = 0;
    while (j < n - 1 && frames[j + 1][0] <= g.t) j++;
    while (j > 0 && frames[j - 1][6] === g.team && frames[j - 1][5] !== 3 && g.t - frames[j - 1][0] <= REPLAY.before) j--;
    const from = Math.min(g.t - REPLAY.minBefore, Math.max(frames[j][0], g.t - REPLAY.before));
    // it ends with the ball in the net (the engine puts it back on the centre spot straight after)
    const slowFrom = g.t - REPLAY.slowBefore, to = Math.min(lastT, end);
    let at = end + REPLAY.gap;
    const cap = htT != null && g.t < htT ? htT - 0.2 : frames[n - 2][0];
    at = Math.max(end, Math.min(at, cap));
    const hold = (slowFrom - from) / REPLAY.move + (to - slowFrom) / REPLAY.slow + REPLAY.still;
    out.push({ goal: g, at, from: Math.max(0, from), slowFrom, to, hold });
  }
  return out;
}

/** Anything that holds the match clock while it plays: a goal replay, or the goal view of a
 * penalty, after which the clock goes on from `back`, once the ball has got there. */
export type Cut = GoalReplay | PenaltyView;
export const isPenaltyView = (c: Cut | null | undefined): c is PenaltyView => !!c && 'back' in c;

/** Every cut of a match, in order. */
export function matchCuts(m: Pick<MatchView, 'events' | 'flights' | 'frames' | 'roster' | 'teamOf'>, htT?: number | null): Cut[] {
  return [...goalReplays(m.events, m.frames, htT), ...penaltyViews(m)].sort((a, b) => a.at - b.at);
}

/** The match second a replay shows `s` real seconds after it starts. */
export function replayClock(r: GoalReplay, s: number): number {
  const fast = (r.slowFrom - r.from) / REPLAY.move;
  if (s <= fast) return r.from + s * REPLAY.move;
  return Math.min(r.to, r.slowFrom + (s - fast) * REPLAY.slow);
}

/** Real seconds a stretch between highlights must last before the viewer calls it a wait. */
const MIN_WAIT = 3;

/** The stretches between highlights at a speed, in match seconds: no shot, big chance or shown set piece in them.
 * Shorter ones are left out, so the pitch never flickers between shaded and clear. */
export function quietSpells(frames: ArrayLike<number>[], pacing: Pacing, moments: SetPieceMoment[], speed: Speed): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  let start = -1, real = 0;
  for (let i = 0; i < frames.length; i++) {
    const t = frames[i][0];
    const quiet = i + 1 < frames.length && pacing.levels[i] <= 1 && !moments.some((sm) => t >= sm.from && t <= sm.to);
    if (quiet) {
      if (start < 0) { start = i; real = 0; }
      real += (frames[i + 1][0] - t) / pacing.rate(i, speed);
    } else if (start >= 0) {
      if (real >= MIN_WAIT) out.push({ from: frames[start][0], to: t });
      start = -1;
    }
  }
  return out;
}
