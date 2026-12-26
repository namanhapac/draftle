// Match time and real time, converted both ways: the same clock on every screen and on the server.
import { isPenaltyView, type Cut, type Pacing, type Speed } from './pacing.ts';

/** Real seconds from kick-off to each frame, per speed, so match time and real time convert both ways. */
export function makeTimeline(frames: ArrayLike<number>[], pacing: Pacing, cuts: Cut[] = []) {
  const idxByVt = (vt: number) => {
    let lo = 0, hi = frames.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (frames[mid][0] <= vt) lo = mid; else hi = mid - 1; }
    return lo;
  };
  // Goal replays and penalties hold the clock on one frame for their real length: the hold
  // comes first in that frame's slot, then play goes on. A penalty has shown the kick by
  // then, so the frames up to `back` take no time.
  const hold = new Float64Array(frames.length);
  const replayAt = new Map<number, number>();
  const shown = new Uint8Array(frames.length);
  cuts.forEach((r, k) => {
    const i = idxByVt(r.at);
    hold[i] += r.hold;
    replayAt.set(i, k);
    if (isPenaltyView(r)) shown.fill(1, i, idxByVt(r.back));
  });
  const cache = new Map<Speed, Float64Array>();
  const cum = (s: Speed) => {
    let c = cache.get(s);
    if (!c) {
      c = new Float64Array(frames.length);
      for (let i = 1; i < frames.length; i++) c[i] = c[i - 1] + hold[i - 1] + (shown[i - 1] ? 0 : (frames[i][0] - frames[i - 1][0]) / pacing.rate(i - 1, s));
      cache.set(s, c);
    }
    return c;
  };
  const at = (real: number, s: Speed): { vt: number; replay: { k: number; s: number } | null } => {
    const c = cum(s);
    let lo = 0, hi = c.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (c[mid] <= real) lo = mid; else hi = mid - 1; }
    const into = real - c[lo];
    if (into < hold[lo]) return { vt: frames[lo][0], replay: { k: replayAt.get(lo)!, s: into } };
    if (shown[lo]) return { vt: frames[lo + 1][0], replay: null };
    return { vt: Math.min(frames[frames.length - 1][0], frames[lo][0] + (into - hold[lo]) * pacing.rate(lo, s)), replay: null };
  };
  return {
    /** Real seconds from kick-off to vt. A vt on a cut's frame counts as after the cut. */
    realOf(vt: number, s: Speed) { const i = idxByVt(vt); return cum(s)[i] + hold[i] + (shown[i] ? 0 : (vt - frames[i][0]) / pacing.rate(i, s)); },
    vtOf(real: number, s: Speed) { return at(real, s).vt; },
    /** Match time at a real time, and the cut playing then (index into cuts, real seconds into it). */
    at,
  };
}
