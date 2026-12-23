// The first match shows only its big chances: about 90 seconds cut from a full match.
import type { MatchView } from '../engine/match-view.ts';
import type { ShotOutcome } from '../engine/types.ts';

export interface Moment {
  /** Match seconds shown, and when the ball is struck. */
  from: number; to: number; at: number;
  minute: number; team: 0 | 1; goal: boolean;
  shooter: string; assist: string | null; how: ShotOutcome;
}

/** Match seconds per real second: the build-up, then the shot. */
export const RATE = { move: 2.6, shot: 1.15 };
/** Real seconds: a goal's card, the pause on a miss, and the cut between moments. */
export const HOLD = { goal: 2.2, miss: 0.7, cut: 0.7 };
const SHOT_LEAD = 2;
const MOVE = { min: 7, max: 14 };
export const TARGET = 80;

export const realSeconds = (m: Moment) =>
  HOLD.cut + (m.at - SHOT_LEAD - m.from) / RATE.move + (m.to - m.at + SHOT_LEAD) / RATE.shot + (m.goal ? HOLD.goal : HOLD.miss);

/** Match seconds per real second at t inside a moment. */
export const rateAt = (m: Moment, t: number) => (t < m.at - SHOT_LEAD ? RATE.move : RATE.shot);

/** The goals and best chances from `since` on (match seconds), up to `target` real seconds of them. */
export function momentsOf(m: MatchView, target = TARGET, since = 0): Moment[] {
  const frames = m.frames;
  const indexAt = (t: number) => {
    let lo = 0, hi = frames.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (frames[mid][0] <= t) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const all = m.events.filter((e) => e.shot && e.t != null && e.t >= since).map((e) => {
    const at = e.t!;
    // the move: back to when the side won the ball or play restarted
    let j = indexAt(at);
    while (j > 0 && frames[j - 1][6] === e.team && frames[j - 1][5] !== 3 && at - frames[j - 1][0] <= MOVE.max) j--;
    const from = Math.max(0, Math.min(at - MOVE.min, Math.max(frames[j][0], at - MOVE.max)));
    const goal = e.shot!.outcome === 'goal';
    const mo: Moment = {
      from, at, to: (e.tEnd ?? at) + 0.9, minute: Math.max(1, Math.ceil(e.minute ?? at / 60)), team: e.team, goal,
      shooter: e.players[0], assist: e.shot!.assist ?? null, how: e.shot!.outcome,
    };
    return { mo, xg: e.shot!.xg };
  });
  // every goal, then the best chances until the time is used
  const picked = all.filter((x) => x.mo.goal);
  let time = picked.reduce((a, x) => a + realSeconds(x.mo), 0);
  for (const x of all.filter((y) => !y.mo.goal).sort((a, b) => b.xg - a.xg)) {
    const s = realSeconds(x.mo);
    if (time + s > target) break;
    if (picked.some((p) => x.mo.from < p.mo.to && x.mo.to > p.mo.from)) continue;
    picked.push(x);
    time += s;
  }
  return picked.map((x) => x.mo).sort((a, b) => a.at - b.at);
}

/** Only the frames the moments need, so the file stays small. */
export function framesFor<T extends ArrayLike<number>>(frames: T[], moments: Moment[]): T[] {
  return frames.filter((f) => moments.some((mo) => f[0] >= mo.from - 1 && f[0] <= mo.to + 2));
}
