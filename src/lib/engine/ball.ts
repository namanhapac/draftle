// The physical ball (spatial-0.14 and later).
//
// Once it is struck the ball is on its own: it flies under gravity, slows in
// the air, bounces, rolls and stops on the grass. Nothing about where it ends
// up is decided at the kick. Whoever gets to it first plays it, and how cleanly
// they do depends on how fast it is coming, how high, and who is on them
// (spatial.ts does the touches). This file is only the physics: moving the
// ball, predicting its path, and working out how to strike it so that it goes
// where the kicker wants (before his own error is added).

export const BALL = {
  g: 9.81,
  /** Rolling resistance on grass, m/s². */
  roll: 0.75,
  /** Air drag on horizontal speed: decel = drag × v² (a size 5 ball is about 0.012 per metre). */
  drag: 0.012,
  /** Share of vertical speed kept on a bounce, and of horizontal speed. */
  restitution: 0.5,
  bounceKeep: 0.78,
  /** Below this vertical speed a bounce dies and the ball rolls. */
  bounceMin: 1.2,
  /** Simulation sub-step, seconds (4 per engine tick of 0.25 s... see SUB in spatial.ts). */
  sub: 0.05,
  /** Hardest a player can strike it, m/s (shots); passes stay well under. */
  maxKick: 32,
};

export interface BallState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /**
   * Gravity on this ball (m/s²). A dipping free kick or a shot struck with
   * topspin drops faster than gravity alone; it goes back to g on the first bounce.
   */
  g: number;
  /** Bend: how fast its path turns in the air (rad/s), until the first bounce or touch. Not set on a ball struck straight. */
  w?: number;
}

/** Move the ball on by dt seconds. */
export function stepBall(b: BallState, dt: number): void {
  const h = Math.hypot(b.vx, b.vy);
  if (b.z > 0 || b.vz > 0) {
    // In the air: drag on the horizontal speed, gravity on the vertical.
    if (h > 0) {
      const nh = h / (1 + BALL.drag * h * dt);
      b.vx *= nh / h;
      b.vy *= nh / h;
      if (b.w) {
        const c = Math.cos(b.w * dt), s = Math.sin(b.w * dt), vx = b.vx;
        b.vx = vx * c - b.vy * s;
        b.vy = vx * s + b.vy * c;
      }
    }
    b.vz -= b.g * dt;
    b.z += b.vz * dt;
    if (b.z <= 0) {
      b.z = 0;
      b.g = BALL.g;
      if (b.w) b.w = 0;
      if (b.vz < -BALL.bounceMin) {
        b.vz = -b.vz * BALL.restitution;
        b.vx *= BALL.bounceKeep;
        b.vy *= BALL.bounceKeep;
      } else b.vz = 0;
    }
  } else if (h > 0) {
    // Rolling: grass and air both slow it.
    const nh = Math.max(0, h - (BALL.roll + BALL.drag * h * h) * dt);
    b.vx *= nh / h;
    b.vy *= nh / h;
  }
  b.x += b.vx * dt;
  b.y += b.vy * dt;
}

export function speedOf(b: BallState): number {
  return Math.hypot(b.vx, b.vy, b.vz);
}

export function isStill(b: BallState): boolean {
  return b.z <= 0 && b.vz <= 0 && Math.hypot(b.vx, b.vy) < 0.15;
}

/** Where the ball will be: one point every `step` seconds, for `horizon` seconds. */
export interface PathPoint {
  t: number;
  x: number;
  y: number;
  z: number;
  /** Ball speed there, m/s. */
  v: number;
}
export function predict(b: BallState, horizon: number, step = 0.1): PathPoint[] {
  const s: BallState = { ...b };
  const out: PathPoint[] = [];
  const n = Math.round(step / BALL.sub);
  let t = 0;
  while (t < horizon - 1e-9) {
    for (let i = 0; i < n; i++) stepBall(s, BALL.sub);
    t += step;
    out.push({ t, x: s.x, y: s.y, z: s.z, v: speedOf(s) });
    if (isStill(s)) break;
  }
  return out;
}

/** Speed a ground pass must leave the foot at to arrive `dist` m away at `arrive` m/s. */
export function groundSpeedFor(dist: number, arrive: number): number {
  const a = BALL.roll;
  const k = BALL.drag;
  return Math.sqrt((arrive * arrive + a / k) * Math.exp(2 * k * dist) - a / k);
}

/** Time a ground ball struck at v0 takes to cover dist (Infinity if it stops first). */
export function groundTime(v0: number, dist: number): number {
  const a = BALL.roll;
  const k = BALL.drag;
  const n = 16;
  let t = 0;
  for (let i = 0; i < n; i++) {
    const s = (dist * (i + 0.5)) / n;
    const v2 = (v0 * v0 + a / k) * Math.exp(-2 * k * s) - a / k;
    if (v2 <= 0.01) return Infinity;
    t += dist / n / Math.sqrt(v2);
  }
  return t;
}

/**
 * Horizontal speed that covers `dist` in the air in `t` seconds against drag
 * (from x(t) = ln(1 + k v0 t) / k).
 */
export function airSpeedFor(dist: number, t: number): number {
  const k = BALL.drag;
  return (Math.exp(k * dist) - 1) / (k * t);
}

/** Time a ball in the air with horizontal speed v0 takes to cover dist. */
export function airTime(v0: number, dist: number): number {
  const k = BALL.drag;
  return (Math.exp(k * dist) - 1) / (k * v0);
}

/**
 * Strike so the ball is at height h when it has gone `dist` m, `t` s from now,
 * under gravity g. Returns horizontal and vertical launch speeds.
 */
export function loftFor(dist: number, t: number, h: number, g = BALL.g): { vh: number; vz: number } {
  return { vh: airSpeedFor(dist, t), vz: (h + 0.5 * g * t * t) / t };
}

/**
 * Strike that passes height z1 after d1 m and z2 after d2 m (d2 > d1) at
 * horizontal speed vh: the dipping free kick over a wall. Returns the vertical
 * speed and the gravity (topspin) that make both true.
 */
export function dipFor(vh: number, d1: number, z1: number, d2: number, z2: number): { vz: number; g: number } {
  const t1 = airTime(vh, d1);
  const t2 = airTime(vh, d2);
  // z = vz t - g t² / 2 at both points.
  const g = (2 * (z1 * t2 - z2 * t1)) / (t1 * t2 * (t2 - t1));
  const vz = (z1 + 0.5 * g * t1 * t1) / t1;
  return { vz, g: Math.max(BALL.g, g) };
}
