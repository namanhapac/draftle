// What the goal view of a penalty shows. The viewer cuts from the pitch to the
// goal for the kick; everything here is read back from the stored replay (ball
// flight, frames, outcome), so any match with a penalty has it, old ones too.

import type { MatchView } from './match-view.ts';
import type { MatchEvent } from './types.ts';

/** goal: he went the wrong way (or stayed). beaten: right way, not far enough.
 * hold: caught. parry: turned out of play. rebound: pushed out, still in play. */
export type PenaltyEnd = 'goal' | 'beaten' | 'hold' | 'parry' | 'rebound' | 'miss';
/** How it missed: miles over, over, off the bar, wide, wide along the ground, off the post. */
export type MissKind = 'sky' | 'over' | 'bar' | 'wide' | 'drag' | 'post';

export interface PenaltyView {
  pen: MatchEvent;
  /** The clock holds at this match second while the view plays, then goes on from `back`. */
  at: number; back: number;
  /** Real seconds the view takes, and how far into it the ball is saved, in or gone. */
  hold: number; hit: number;
  end: PenaltyEnd;
  miss?: MissKind;
  /** Where the ball crosses the line, seen from the spot: metres right of the middle, and up. */
  x: number; y: number;
  /** Where his gloves end up, the same way; null when he stays in the middle. */
  dive: { x: number; y: number } | null;
  /** Metres a second the ball goes sideways off his gloves. */
  drift: number;
  /** Same on every screen: picks the small random things (bend, the fan who speaks). */
  seed: number;
}

/** Real seconds: the blocks closing and opening at each cut, the wait before the kick, the ball's flight, and what is shown after it. */
export const PENALTY = { wipe: 0.5, wait: 1.9, fly: 0.95, after: { goal: 2.5, beaten: 2.5, hold: 2.5, parry: 2.5, rebound: 1.25, miss: 3.7 } };

/** Match seconds before the kick that the view takes over: the taker still stands at his mark. */
const CUT_BEFORE = 1.3;
const HALF_GOAL = 3.66, BAR = 2.44, G = 9.81;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Stable 0..1 number. */
export const drawn = (s: number) => { const v = Math.sin(s * 12.9898 + 4.1) * 43758.5453; return v - Math.floor(v); };

export function penaltyViews(m: Pick<MatchView, 'events' | 'flights' | 'frames' | 'roster' | 'teamOf'>): PenaltyView[] {
  const F = m.frames, n = F.length;
  const out: PenaltyView[] = [];
  if (n < 2) return out;
  const idx = (t: number) => {
    let lo = 0, hi = n - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (F[mid][0] <= t) lo = mid; else hi = mid - 1; }
    return lo;
  };
  for (const e of m.events) {
    if (e.shot?.chance !== 'penalty' || e.t == null) continue;
    const t = e.t, tEnd = e.tEnd ?? t + 0.5;
    const f = m.flights.find((x) => x.kind === 'shot' && Math.abs(x.t0 - t) < 0.3);
    if (!f) continue;
    const i0 = idx(t - CUT_BEFORE);
    const dir = f.x0 > 52.5 ? 1 : -1;
    const across = (y: number) => dir * (y - 34);

    // When and where the ball gets there. The ledger's end time and spot won't do for a
    // parry (the shot stays open until somebody else touches it), and the frames only catch
    // the ball on its way: follow its line and its fall from the last one before the goal.
    const goalX = dir === 1 ? 105 : 0;
    const saved = e.shot.outcome !== 'goal' && e.shot.outcome !== 'off_target';
    const far = Math.abs(goalX - f.x0) - (saved ? 0.6 : 0);
    let T = tEnd - t, x = across(f.y1), y = f.peak * 0.6;
    for (let i = idx(t) + 1; i < n && F[i][5] !== 0 && F[i][5] !== 3; i++) {
      const s = F[i][0] - t, gone = Math.abs(F[i][1] - f.x0);
      if (gone > far || s > 1.5) break;
      if (gone < 2) continue;
      T = (far / gone) * s;
      const vz = (F[i][3] - 0.1) / s + (G * s) / 2;
      y = 0.1 + vz * T - (G * T * T) / 2;
      x = across(f.y0 + ((F[i][2] - f.y0) * T) / s);
    }
    const i1 = Math.min(n - 1, idx(t + Math.min(T, tEnd - t) - 1e-4) + 1);
    if (F[i1][0] <= F[i0][0]) continue;

    // The keeper: whoever of theirs stands nearest the middle of the goal, and which way he went.
    let gk = -1, best = Infinity;
    m.roster.forEach((id, i) => {
      if (m.teamOf(id) === e.team) return;
      const d = Math.hypot(F[i0][8 + 2 * i] - goalX, F[i0][9 + 2 * i] - 34);
      if (d < best) { best = d; gk = i; }
    });
    const went = gk < 0 ? 0 : across(F[i1][9 + 2 * gk]);
    const guess = !(Math.abs(went) > 0.3) ? 0 : Math.sign(went);

    const seed = Math.round(t * 4), r = (k: number) => drawn(seed + k * 7.7);
    const side = Math.sign(x) || 1;
    let end: PenaltyEnd, miss: MissKind | undefined, drift = 0;
    let dive: PenaltyView['dive'] = guess ? { x: guess * (2.3 + 0.6 * r(5)), y: 0.5 + 0.9 * r(6) } : null;
    if (e.shot.outcome === 'goal') {
      x = clamp(x, -3.4, 3.4);
      y = clamp(y, 0.14, 2.2);
      end = guess === side && Math.abs(x) > 1.2 ? 'beaten' : 'goal';
      if (end === 'beaten') dive = { x: side * Math.min(2.4, Math.abs(x) - 0.75), y: y > 1 ? y - 0.42 : y + 0.45 };
    } else if (e.shot.outcome === 'off_target') {
      end = 'miss';
      const wide = Math.abs(x) - HALF_GOAL;
      if (wide <= 0 && y < BAR + 0.06) y = BAR + 0.06;
      if (wide > 0 && y < BAR + 0.3) {
        // As close as this, it clips the post on its way past.
        miss = wide < 0.3 ? 'post' : y < 0.4 ? 'drag' : 'wide';
        x = side * (miss === 'post' ? 3.72 : clamp(Math.abs(x), 4.15, 4.8));
        y = miss === 'drag' ? 0.14 : clamp(y, 0.3, 2.2);
      } else {
        miss = y < BAR + 0.25 ? 'bar' : y < 3.6 ? 'over' : 'sky';
        x = side * Math.min(Math.abs(x), 3.4);
        y = miss === 'bar' ? BAR + 0.06 : miss === 'over' ? Math.max(2.95, y) : clamp(y, 5.2, 6);
      }
    } else {
      x = clamp(x, -3.3, 3.3);
      y = clamp(y, 0.14, 2.25);
      dive = { x, y };
      // What came of it: in his hands, dead within a moment, or anybody's.
      const next = idx(F[i1][0] + 1.2);
      let caught = false, dead = false;
      for (let i = i1; i <= next; i++) {
        if (F[i][5] === 0) { caught = F[i][4] === gk; break; }
        if (F[i][5] === 3) { dead = true; break; }
      }
      end = caught ? 'hold' : dead ? 'parry' : 'rebound';
      const j = Math.min(n - 1, i1 + 2);
      if (end === 'rebound') drift = clamp((across(F[j][2]) - across(F[i1][2])) / Math.max(0.25, F[j][0] - F[i1][0]), -3, 3);
    }
    const hit = PENALTY.wipe / 2 + PENALTY.wait + PENALTY.fly;
    out.push({ pen: e, at: F[i0][0], back: F[i1][0], hit, hold: hit + PENALTY.after[end] + PENALTY.wipe / 2, end, miss, x, y, dive, drift, seed });
  }
  return out;
}
