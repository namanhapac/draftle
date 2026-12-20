// How the viewer draws the ball in the air. The engine moves it in a straight
// line at a steady speed (that is all its rules need); here each flight gets a
// shape of its own from its kind and a per-flight random draw: ground passes
// slow as they roll, crosses whip and curl, long balls hang, shots swerve and
// dip. Start and end points and times are the engine's, so the ball still
// arrives exactly where and when the match says.

import type { BallFlight } from './spatial.ts';

export interface BallPos { x: number; y: number; z: number }

/** Stable 0..1 number per flight, from where and when it started. */
function draw(f: BallFlight, salt: number): number {
  const v = Math.sin(f.t0 * 12.9898 + f.x0 * 78.233 + f.y0 * 37.719 + salt * 4.123) * 43758.5453;
  return v - Math.floor(v);
}

interface Shape {
  /** Progress along the line after u of the time: >1 rolls out fast then slows. */
  ease: number;
  /** Sideways bend at the middle, metres (sign = side). */
  bend: number;
  /** Height scale, and where the peak sits (0.5 = middle, higher = later dip). */
  lift: number;
  peakAt: number;
}

function shapeOf(f: BallFlight): Shape {
  const r1 = draw(f, 1), r2 = draw(f, 2), r3 = draw(f, 3);
  const side = r2 < 0.5 ? -1 : 1;
  const len = Math.hypot(f.x1 - f.x0, f.y1 - f.y0);
  const lofted = f.peak >= 1.5;
  switch (f.kind) {
    case 'pass':
    case 'through':
      // Ground balls roll out fast and die; a lofted one floats.
      return lofted
        ? { ease: 1.15, bend: side * (0.4 + r1 * 1.2), lift: 0.8 + r3 * 0.5, peakAt: 0.5 }
        : { ease: 1.5 + r1 * 0.5, bend: side * r3 * Math.min(1.2, len * 0.04), lift: 1, peakAt: 0.5 };
    case 'long':
      return { ease: 1.1 + r1 * 0.2, bend: side * (0.6 + r3 * 2), lift: 0.75 + r1 * 0.6, peakAt: 0.45 + r3 * 0.1 };
    case 'cross':
      // Whipped in: curls a few metres, the peak early so it drops onto the runner.
      return { ease: 1.25, bend: side * (1.2 + r1 * 3), lift: 0.6 + r3 * 0.7, peakAt: 0.4 + r1 * 0.15 };
    case 'clear':
      return { ease: 1.2, bend: side * r1 * 2.5, lift: 0.8 + r3 * 0.6, peakAt: 0.5 };
    case 'shot': {
      // Half are struck clean and straight, the rest curl or dip.
      const curl = r1 < 0.5 ? side * (0.6 + r3 * 2.4) * Math.min(1, len / 16) : side * r3 * 0.5;
      const dip = f.outcome === 'off_target' && f.peak > 2 ? 0.45 : 0.55 + r1 * 0.25;
      return { ease: 1.3 + r3 * 0.4, bend: curl, lift: 0.8 + r2 * 0.9, peakAt: dip };
    }
  }
}

/** Arc height at s (0..1) with its top at `at`. */
function arc(s: number, at: number): number {
  const k = s < at ? s / at : (1 - s) / (1 - at);
  return 1 - (1 - k) * (1 - k);
}

/** Where the ball is drawn u (0..1) of the way through flight f. */
export function flightPos(f: BallFlight, u: number): BallPos {
  const sh = shapeOf(f);
  const s = 1 - Math.pow(1 - Math.min(1, Math.max(0, u)), sh.ease);
  const dx = f.x1 - f.x0, dy = f.y1 - f.y0, L = Math.hypot(dx, dy) || 1;
  const b = sh.bend * 4 * s * (1 - s);
  return {
    x: f.x0 + dx * s - (dy / L) * b,
    y: f.y0 + dy * s + (dx / L) * b,
    z: f.peak * sh.lift * arc(s, sh.peakAt),
  };
}

/** The flight under way at match time t, if any (flights are in time order). */
export function flightAt(flights: BallFlight[], t: number): BallFlight | null {
  let lo = 0, hi = flights.length - 1, i = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (flights[mid].t0 <= t) { i = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (i < 0) return null;
  const f = flights[i];
  return t <= f.t0 + f.dur ? f : null;
}

/** A fast ball leaves a short trail behind it. */
export function hasTrail(f: BallFlight): boolean {
  return f.kind === 'shot' || f.kind === 'cross' || f.kind === 'long' || (f.kind === 'through' && f.peak >= 1.5);
}
