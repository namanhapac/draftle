// Draws the goal view of a penalty: the goal from the spot, a keeper who is the
// same plain shadow in every match, the ball, and a crowd that reacts. All of it
// is drawn in code on a small pixel canvas, a pure function of the seconds into the view.
import { drawn as rnd, PENALTY, type MissKind, type PenaltyView } from '@/lib/engine/penalty-view';

export const W = 360, H = 240;
type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];
type Tone = [string, string, string]; // light, base, dark
type Mood = 'sit' | 'up' | 'joy' | 'woe'; // up: on their toes; woe: hands on heads

const INK = '#22201c', CREAM = '#fff7e8';
const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const mix = (a: number, b: number, k: number) => a + (b - a) * k;
const lp = (a: Pt, b: Pt, k: number): Pt => [mix(a[0], b[0], k), mix(a[1], b[1], k)];
const smooth = (k: number) => { const c = clamp(k); return c * c * (3 - 2 * c); };
const easeOut = (k: number) => 1 - (1 - clamp(k)) ** 2.2;

// ---------------------------------------------------------------- the camera
// Metres to pixels: x right of the middle of the goal, y up, d away from the camera.
const FOCAL = 544, HORIZON = 152, EYE = 0.68;
const LINE = 16, SPOT = 5, BOARDS = 22;
const R = 0.14; // the ball, a little larger than life
const at = (x: number, y: number, d: number): [number, number, number] => { const s = FOCAL / d; return [W / 2 + x * s, HORIZON - (y - EYE) * s, s]; };
const PX = FOCAL / LINE; // pixels per metre on the goal line
const GROUND = Math.round(at(0, 0, LINE)[1]) + 3;
const BOARD_TOP = Math.round(at(0, 1.05, BOARDS)[1]) - 1;

const rect = (c: Ctx, col: string, x: number, y: number, w: number, h: number) => { c.fillStyle = col; c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
function pixelLine(c: Ctx, ax: number, ay: number, bx: number, by: number) {
  let x = Math.round(ax), y = Math.round(ay);
  const x1 = Math.round(bx), y1 = Math.round(by);
  const dx = Math.abs(x1 - x), dy = -Math.abs(y1 - y), sx = x < x1 ? 1 : -1, sy = y < y1 ? 1 : -1;
  let e = dx + dy;
  for (;;) {
    c.fillRect(x, y, 1, 1);
    if (x === x1 && y === y1) break;
    const e2 = 2 * e;
    if (e2 >= dy) { e += dy; x += sx; }
    if (e2 <= dx) { e += dx; y += sy; }
  }
}
function layer(paint: (c: Ctx) => void): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  paint(cv.getContext('2d')!);
  return cv;
}

// ---------------------------------------------------------------- ground, goal, net
function paintTurf(c: Ctx) {
  const top = Math.round(at(0, 0, BOARDS)[1]);
  for (let y = top; y < H; y++) {
    const m = LINE - (FOCAL * EYE) / (y - HORIZON + 0.5);
    rect(c, Math.floor(m / 2.75) & 1 ? '#13563b' : '#1f7350', 0, y, W, 1);
  }
  for (const [col, from] of [['#ffffff14', 0], ['#0a3a2640', 900]] as const) {
    c.fillStyle = col;
    for (let i = from; i < from + 420; i++) { const y = top + 4 + Math.floor(rnd(i) * (H - top - 4)); c.fillRect(Math.floor(rnd(i + 0.5) * W), y, 1, y > 205 ? 2 : 1); }
  }
  rect(c, CREAM, 0, at(0, 0, LINE)[1] - 1, W, 2);
  rect(c, CREAM, 0, at(0, 0, LINE - 5.5)[1], W, 2);
  const [sx, sy] = at(0, 0, SPOT);
  for (let y = -4; y <= 4; y++) { const w = Math.round(17 * Math.sqrt(1 - (y / 4.6) ** 2)); rect(c, CREAM, sx - w, Math.round(sy) + y - 2, w * 2, 1); }
  ['#7d2620', '#1d3557', INK, '#1d3557', INK, '#7d2620'].forEach((col, i) => {
    const x = i * 72 - 36, y = BOARD_TOP + 1;
    rect(c, col, x, y, 72, top - y);
    rect(c, '#ffffff30', x, y, 72, 2);
    rect(c, '#00000040', x, top - 4, 72, 4);
    for (let j = 0; j < 4; j++) for (let r = 0; r < 9; r++) rect(c, '#b7ab92', x + 15 + j * 12 + (r < 5 ? r : 8 - r), y + 7 + r, 4, 1);
  });
  rect(c, INK, 0, BOARD_TOP, W, 1);
}

const POST = 3.66, BAR = 2.44;
/** The net, bulging where the ball hit it `age` seconds ago. */
function paintNet(c: Ctx, hit: Pt | null, age = 0) {
  const N = 26, M = 9;
  const amp = hit ? Math.exp(-age * 2.6) * Math.cos(age * 15) * 0.55 + Math.exp(-age * 1.4) * 0.5 : 0;
  const knot = (x0: number, v: number) => {
    let x = x0, y = BAR * (1 - v), d = LINE + 0.9 + 1.4 * v;
    if (hit) {
      const dx = x - hit[0], dy = y - hit[1], q = Math.exp(-(dx * dx + dy * dy) * 1.1);
      const w = Math.exp(-age * 2) * Math.sin(age * 16 - Math.hypot(dx, dy) * 3) * 0.05;
      x += w - dx * q * amp * 0.9; y += w - dy * q * amp * 0.9 - q * amp * 0.12; d += q * amp * 1.2;
    }
    return at(x, Math.max(0, y), d);
  };
  const X = (i: number) => -POST + (2 * POST * i) / N;
  c.fillStyle = 'rgba(255,247,232,.3)';
  for (let i = 0; i <= N; i++) {
    let a = at(X(i), BAR, LINE);
    for (let j = 0; j <= M; j++) { const b = knot(X(i), j / M); pixelLine(c, a[0], a[1], b[0], b[1]); a = b; }
  }
  for (let j = 0; j <= M; j++) {
    for (let i = 1; i <= N; i++) { const a = knot(X(i - 1), j / M), b = knot(X(i), j / M); pixelLine(c, a[0], a[1], b[0], b[1]); }
    for (const s of [-1, 1]) { const e = knot(s * POST, j / M), f = at(s * POST, BAR * (1 - j / M), LINE); pixelLine(c, f[0], f[1], e[0], e[1]); }
  }
}
function paintFrame(c: Ctx) {
  const [x0, y0] = at(-POST, BAR, LINE), [x1, y1] = at(POST, 0, LINE), t = 5;
  const a = Math.round(x0), b = Math.round(x1), u = Math.round(y0), v = Math.round(y1);
  rect(c, INK, a - t - 1, u - t - 1, b - a + 2 * t + 2, t + 2); rect(c, INK, a - t - 1, u - t, t + 2, v - u + t + 2); rect(c, INK, b - 1, u - t, t + 2, v - u + t + 2);
  rect(c, CREAM, a - t, u - t, b - a + 2 * t, t); rect(c, CREAM, a - t, u - t, t, v - u + t + 1); rect(c, CREAM, b, u - t, t, v - u + t + 1);
  rect(c, '#c9bc9f', a, u - 1, b - a, 1); rect(c, '#c9bc9f', a - 2, u, 2, v - u + 1); rect(c, '#c9bc9f', b + t - 2, u - t, 2, v - u + t + 1);
}

// ---------------------------------------------------------------- crowd
interface Fan { x: number; y: number; away: boolean; skin: string; shirt: string; hair: string; p: number; row: number }
const ROWS = 14, ROW = 11;
/** Home fans fill the end; the away fans have the block on the right. */
function seatFans(home: string[], away: string[]): Fan[] {
  const SKIN = ['#e8b48c', '#c98a5e', '#8d5a3b', '#5e3a27'];
  const pick = (l: string[], r: number) => l[Math.floor(r * l.length)];
  const HOME = [home[0], home[0], home[0], home[0], home[1], home[1], '#f6eedc', '#3a352d'], AWAY = [away[0], away[0], away[0], away[1]];
  const fans: Fan[] = [];
  for (let row = ROWS - 1; row >= 0; row--) for (let i = 33; i >= 0; i--) {
    const s = row * 97 + i;
    if (rnd(s) < 0.06) continue;
    const x = i * 11 + (row & 1) * 5 - 5 + Math.round(rnd(s + 0.3) * 2), isAway = x > 292;
    fans.push({ x, y: BOARD_TOP - row * ROW + 3, away: isAway, skin: pick(SKIN, rnd(s + 0.1)), shirt: pick(isAway ? AWAY : HOME, rnd(s + 0.2)), hair: rnd(s + 0.4) < 0.7 ? INK : '#7a4a25', p: rnd(s + 0.6), row });
  }
  return fans;
}
function paintFan(c: Ctx, f: Fan, t: number, mood: Mood, k: number) {
  const hop = mood === 'joy' ? Math.round(Math.abs(Math.sin(t * 9 + f.p * 6.3)) * 6 * k * (0.4 + f.p * 0.6))
    : mood === 'up' ? Math.round(2 + Math.sin(t * 14 + f.p * 6) * k) : mood === 'woe' ? -Math.round(k) : 0;
  const x = f.x + (mood === 'woe' ? Math.round(Math.sin(t * 1.7 + f.p * 6.3) * 0.8 * k) : 0), y = f.y - hop;
  rect(c, f.shirt, x - 1, y - 5, 8, 9);
  if (mood === 'joy' && k > 0.2 && f.p > 0.25) {
    rect(c, f.shirt, x - 2, y - 10, 2, 6); rect(c, f.shirt, x + 6, y - 10, 2, 6);
    rect(c, f.skin, x - 2, y - 12, 2, 2); rect(c, f.skin, x + 6, y - 12, 2, 2);
  }
  rect(c, f.skin, x + 1, y - 10, 4, 5); rect(c, f.hair, x + 1, y - 11, 4, 2);
  if (mood === 'woe' && k > 0.4 && f.p > 0.2) {
    rect(c, f.shirt, x - 2, y - 9, 2, 5); rect(c, f.shirt, x + 6, y - 9, 2, 5); rect(c, f.shirt, x - 1, y - 10, 2, 2); rect(c, f.shirt, x + 5, y - 10, 2, 2);
    rect(c, f.skin, x, y - 12, 6, 2);
  }
}
function paintCrowd(c: Ctx, fans: Fan[], t: number, home: Mood, away: Mood, k: number) {
  rect(c, '#17151a', 0, 0, W, BOARD_TOP + 1);
  for (let r = 0; r < ROWS; r++) rect(c, '#24222b', 0, BOARD_TOP - r * ROW + 3, W, 2);
  for (const f of fans) paintFan(c, f, t, f.away ? away : home, k);
  // The stand falls into shadow so the goal stands out.
  rect(c, `rgba(18,16,28,${0.7 - 0.26 * k})`, 0, 0, W, BOARD_TOP + 1);
  for (let y = 0; y < 60; y += 2) rect(c, 'rgba(18,16,28,.35)', 0, y, W, 1);
  rect(c, 'rgba(18,16,28,.35)', 0, 0, W, 26);
}

// ---------------------------------------------------------------- ball
const BALL_COLOURS = [[255, 247, 232], [222, 204, 170], [176, 146, 112], [92, 58, 42], [44, 30, 26]];
const ballRadius = (scale: number) => Math.max(R * scale, 6.2); // never so small that it gets lost against the net
function paintBall(c: Ctx, art: Uint8ClampedArray, cx0: number, cy0: number, r: number, turn: number) {
  const cx = Math.round(cx0), cy = Math.round(cy0), n = Math.ceil(r) + 1, big = r > 8, st = big ? 1 : 3;
  const rot = Math.round(turn * 4) / 4, co = Math.cos(rot), si = Math.sin(rot);
  for (let y = -n; y <= n; y++) for (let x = -n; x <= n; x++) {
    const q = Math.hypot(x, y);
    if (q > r + 0.35) continue;
    if (q > r - 0.75) { rect(c, INK, cx + x, cy + y, 1, 1); continue; }
    const sum = [0, 0, 0];
    let k = 0;
    for (let a = 0; a < st; a++) for (let b = 0; b < st; b++) {
      const u = ((x + (a + 0.5) / st - 0.5) / r) * 14, v = ((y + (b + 0.5) / st - 0.5) / r) * 14;
      const i = (Math.floor(15 + u * si + v * co) * 30 + Math.floor(15 + u * co - v * si)) * 4;
      if (art[i + 3] > 99) { for (let j = 0; j < 3; j++) sum[j] += art[i + j]; k++; }
    }
    if (!k) continue;
    let near = 0, best = Infinity;
    BALL_COLOURS.forEach((p, i) => { const d = p.reduce((s, v, j) => s + (v - sum[j] / k) ** 2, 0); if (d < best) { best = d; near = i; } });
    if (!big && near === 2) near = 1;
    rect(c, `rgb(${BALL_COLOURS[near]})`, cx + x, cy + y, 1, 1);
  }
}
/** An ellipse on the grass. */
function paintShadow(c: Ctx, x: number, y: number, w: number, h: number, alpha: number) {
  for (let i = -Math.floor(h); i <= h; i++) { const k = Math.round(w * Math.sqrt(Math.max(0, 1 - (i / (h + 0.5)) ** 2))); rect(c, `rgba(8,30,20,${alpha})`, x - k, Math.round(y) + i, k * 2, 1); }
}

interface BallAt { x: number; y: number; d: number; turn: number; behind?: boolean; gone?: boolean; held?: boolean }
/** Where the ball is `t` seconds after the kick (it is saved, in or gone at PENALTY.fly). */
function ballAt(p: PenaltyView, t: number): BallAt {
  const side = Math.sign(p.x) || 1, a = t - PENALTY.fly, turn = 9 * side;
  const inGoal = p.end === 'goal' || p.end === 'beaten', wood = p.miss === 'post' || p.miss === 'bar';
  if (t < 0) return { x: 0, y: R, d: SPOT, turn: 0 };
  if (a < 0) {
    const f = t / PENALTY.fly, u = 1.12 * f - 0.12 * f * f;
    const bend = side * mix(-0.12, 0.2, rnd(p.seed + 69.3)) * (p.miss === 'drag' ? 0.3 : 1), rise = p.miss === 'drag' ? 0.02 : p.y > 1 ? 0.35 : 0.12;
    const end = inGoal || (p.end === 'miss' && !wood) ? LINE : wood ? LINE - 0.15 : LINE - 0.35;
    return { x: p.x * u + bend * Math.sin(u * Math.PI), y: mix(R, p.y, u) + rise * 4 * u * (1 - u), d: mix(SPOT, end, u), turn: u * turn };
  }
  /** Up at v, down at g, then one low bounce. */
  const bounce = (v: number, g: number, back: number) => {
    const land = (v + Math.sqrt(v * v + 4 * g * (p.y - R))) / (2 * g), b = a - land;
    return b < 0 ? p.y + v * a - g * a * a : R + Math.max(0, back * b - g * b * b);
  };
  if (inGoal) { // into the net, then it drops
    const b = Math.max(0, a - 0.16);
    return { x: p.x - (p.end === 'goal' ? side * clamp((a - 0.3) * 0.35, 0, 0.35) : 0), y: Math.max(R, p.y - 4.2 * b * b), d: LINE + 1.45 * easeOut(a / 0.16) - Math.min(0.5, b * 0.5), turn: turn + Math.min(a, 1.2) * 3, behind: true };
  }
  if (p.end === 'hold') return { x: p.x, y: p.y, d: LINE, turn, held: true };
  if (p.end === 'parry') return { x: p.x + side * (p.y > 1 ? 2.9 : 2.5) * a, y: bounce(p.y > 1 ? 2.6 : 3.4, 5.5, 2.2), d: LINE - 0.4 - a * 2.6, turn: turn - a * 11 * side };
  if (p.end === 'rebound') return { x: p.x + p.drift * a, y: bounce(2.4, 5.5, 2.6), d: LINE - 0.4 - a * 8.2, turn: turn - a * 9 * side }; // back out towards us
  if (p.miss === 'post') return { x: p.x + side * 2.6 * a, y: bounce(1.6, 4, 1.3), d: LINE - 0.2 - a * 2.2, turn: turn + a * 10 * side };
  if (p.miss === 'bar') return { x: p.x + side * a * 0.8, y: p.y + 4.6 * a - 4.2 * a * a, d: LINE + a * 5, turn: turn + a * 9, behind: true, gone: a > 1.05 };
  const away = 6.8;
  if (p.miss === 'over' || p.miss === 'sky') { const d = LINE + away * a; return { x: p.x * (1 + a * 0.35), y: p.y + (p.miss === 'sky' ? 6 : 2.4) * a - 1.5 * a * a, d, turn: turn + a * 8, behind: true, gone: d > BOARDS + 1.5 }; }
  // wide: on to the boards, and back off them
  const reach = (BOARDS - LINE - 0.3) / away, q = Math.min(a, reach), b = Math.max(0, a - reach);
  return { x: p.x + side * q * 1.4, y: Math.max(R, p.y - 1.2 * q * q - 3.5 * b * b), d: LINE + away * q - Math.min(1.6, b * 2), turn: turn + a * 6, behind: true };
}

// ---------------------------------------------------------------- keeper
// One plain figure for every match: a shadow with a light edge and white gloves.
// No face, hair or skin, so he is nobody in particular (Nam, 2026-12-25).
const K = {
  edge: '#cfc6b2', seam: '#0c0c0f', band: '#1c1c22',
  body: ['#45454f', '#2c2c34', '#1c1c22'] as Tone, dark: ['#33333b', '#212127', '#151519'] as Tone,
  glove: ['#ffffff', '#f6eedc', '#c9bc9f'] as Tone, cuff: ['#8d8779', '#6f6a5f', '#55514a'] as Tone,
};
/** Joints in pixels, y up, from the middle of the goal line. Index 0 is the left of the picture. */
interface Pose { hip: Pt; angle: number; feet: [Pt, Pt]; hands: [Pt, Pt]; knees: [number, number]; elbows: [number, number]; toes?: number; headOver?: boolean }
const TRUNK = 19, ARM = 13.5, LEG = 13;

/** On his line: bouncing, swaying, arms out. */
function waiting(t: number): Pose {
  const b = Math.abs(Math.sin(t * 5.2)) * 2.4, x = Math.sin(t * 2.6) * 5, f = Math.sin(t * 5.2) * 2.5, up = b > 1.6 ? 1 : 0;
  return { hip: [x, 21 + b], angle: Math.PI / 2 - Math.sin(t * 2.6) * 0.05, feet: [[x * 0.7 - 12, up], [x * 0.7 + 12, up]], hands: [[x - 25, 40 + f], [x + 25, 40 - f]], knees: [-1, 1], elbows: [1, -1] };
}
/** Diving so his gloves reach T at k = 1; then `fall` seconds of coming down, with the ball if he has it. */
function diving(from: Pose, T: Pt, k: number, fall: number, holds: boolean): Pose {
  const s = Math.sign(T[0]) || 1, hipY = clamp(T[1] * 0.62, 11, 36), th = Math.asin(clamp((T[1] - hipY) / 47, -0.35, 0.75));
  const u: Pt = [Math.cos(th) * s, Math.sin(th)], q: Pt = [-u[1] * s, u[0] * s]; // along the body, and up square to it
  const hipEnd: Pt = [T[0] - u[0] * 47, T[1] - u[1] * 47], angEnd = s > 0 ? th : Math.PI - th;
  const crouch = smooth(k / 0.25) * (1 - smooth((k - 0.25) / 0.3)), e = smooth((k - 0.12) / 0.88);
  let hip = lp(from.hip, hipEnd, e), angle = mix(from.angle, angEnd, smooth((k - 0.1) / 0.75));
  hip = [hip[0], hip[1] - crouch * 6 + Math.sin(e * Math.PI) * 3];
  const near = s > 0 ? 1 : 0, far = 1 - near;
  const handEnd = [-3.5, 3.5].map((o): Pt => [T[0] - u[0] * 3 + q[0] * o, T[1] - u[1] * 3 + q[1] * o]); // lower, upper
  const footEnd: [Pt, Pt] = [[0, 0], [0, 0]];
  footEnd[near] = [hipEnd[0] - u[0] * 23 - q[0] * 6, Math.max(2, hipEnd[1] - u[1] * 23 - q[1] * 6)];
  footEnd[far] = [hipEnd[0] - u[0] * 17 + q[0] * 9, hipEnd[1] - u[1] * 17 + q[1] * 9];
  const feet: [Pt, Pt] = [[0, 0], [0, 0]], hands: [Pt, Pt] = [[0, 0], [0, 0]];
  for (const i of [0, 1] as const) {
    feet[i] = lp(from.feet[i], footEnd[i], i === near ? smooth((k - 0.35) / 0.65) : smooth((k - 0.15) / 0.7));
    hands[i] = lp(from.hands[i], handEnd[i === near ? 0 : 1], smooth((k - 0.08) / 0.92));
  }
  if (fall > 0) {
    const d = clamp(fall / 0.42) ** 2, pin = holds ? smooth((fall - 0.3) / 0.4) : 0; // a clean catch is pinned to the turf
    hip = [hipEnd[0] + easeOut(fall / 0.7) * 7 * s, mix(hipEnd[1], 7, d)];
    angle = mix(angEnd, s > 0 ? 0.06 : Math.PI - 0.06, d);
    const v: Pt = [Math.cos(angle), Math.sin(angle)], on = (a: number, b: number): Pt => [hip[0] + v[0] * a, Math.max(3, hip[1] + v[1] * a + b)];
    hands[near] = lp(lp(handEnd[0], on(44, -2), d), on(38, -3), pin);
    hands[far] = lp(lp(handEnd[1], on(43, 4), d), on(37, 9), pin);
    feet[near] = lp(footEnd[near], on(-24, -3), d);
    feet[far] = lp(footEnd[far], on(-17, 7), d);
  }
  return { hip, angle, feet, hands, knees: s > 0 ? [1, 1] : [-1, -1], elbows: s > 0 ? [-1, -1] : [1, 1], toes: -s * 0.4, headOver: k > 0.3 };
}

const inkBuf: (string | null)[] = new Array(W * H).fill(null), partBuf = new Uint8Array(W * H);
/** Middle joint of a limb of two bones of length l, and its end pulled within reach. */
function joint(a: Pt, b: Pt, l: number, bend: number): [Pt, Pt] {
  const dx = b[0] - a[0], dy = b[1] - a[1], q = Math.hypot(dx, dy) || 1, d = Math.min(l * 2 - 0.05, q), h = Math.sqrt(Math.max(0, l * l - (d * d) / 4));
  return [[a[0] + ((dx / q) * d) / 2 - (dy / q) * h * bend, a[1] + ((dy / q) * d) / 2 + (dx / q) * h * bend], [a[0] + (dx / q) * d, a[1] + (dy / q) * d]];
}
/** Draws him and returns where his fingertips are (picture pixels). */
function paintKeeper(c: Ctx, p: Pose): [Pt, Pt] {
  const X0 = W / 2, Y0 = GROUND;
  inkBuf.fill(null); partBuf.fill(0);
  let part = 0;
  const put = (x: number, y: number, col: string) => { if (x >= 0 && y >= 0 && x < W && y < H) { inkBuf[y * W + x] = col; partBuf[y * W + x] = part; } };
  const pic = (q: Pt): Pt => [X0 + q[0], Y0 - q[1]];
  /** A rounded limb from a to b, lit from the top left. */
  const limb = (a: Pt, b: Pt, ra: number, rb: number, col: Tone) => {
    part++;
    const A = pic(a), B = pic(b), m = Math.max(ra, rb), dx = B[0] - A[0], dy = B[1] - A[1], L = dx * dx + dy * dy || 1;
    for (let y = Math.floor(Math.min(A[1], B[1]) - m); y <= Math.max(A[1], B[1]) + m; y++) for (let x = Math.floor(Math.min(A[0], B[0]) - m); x <= Math.max(A[0], B[0]) + m; x++) {
      const k = clamp(((x - A[0]) * dx + (y - A[1]) * dy) / L), nx = x - A[0] - dx * k, ny = y - A[1] - dy * k, r = mix(ra, rb, k);
      if (nx * nx + ny * ny > r * r) continue;
      const l = (-nx * 0.55 - ny * 0.83) / r;
      put(x, y, col[l > 0.5 ? 0 : l < -0.38 ? 2 : 1]);
    }
  };
  const u: Pt = [Math.cos(p.angle), Math.sin(p.angle)], n: Pt = [u[1], -u[0]];
  const on = (a: number, b: number): Pt => [p.hip[0] + u[0] * a + n[0] * b, p.hip[1] + u[1] * a + n[1] * b];
  for (const i of [0, 1] as const) {
    const s = i ? 1 : -1, hip = on(0, s * 4.5), [knee, foot] = joint(hip, p.feet[i], LEG, p.knees[i]);
    limb(knee, foot, 3.4, 2.9, K.body);
    limb([foot[0] - 1, foot[1] + 1.5], [foot[0] + (p.toes ?? s) * 4, foot[1] + 1.2], 2.6, 2.3, K.dark);
    limb(hip, knee, 4.6, 3.8, K.body);
    limb(hip, lp(hip, knee, 0.62), 5.4, 5, K.dark);
  }
  part++;
  const mid = pic(p.hip); // trunk, wider at the shoulders
  for (let y = Math.floor(mid[1] - 34); y <= mid[1] + 34; y++) for (let x = Math.floor(mid[0] - 34); x <= mid[0] + 34; x++) {
    const dx = x - mid[0], dy = mid[1] - y, a = dx * u[0] + dy * u[1], w = dx * n[0] + dy * n[1];
    if (a < -3 || a > TRUNK + 4) continue;
    const half = a > TRUNK ? 9.8 - (a - TRUNK) * 1.5 : mix(6.6, 9.8, clamp(a / TRUNK));
    if (Math.abs(w) > half) continue;
    const l = ((-w * n[0]) / half) * 0.55 + ((w * n[1]) / half) * 0.83;
    put(x, y, a < 0 ? K.dark[1] : a > 10.5 && a < 13.5 ? K.band : K.body[l > 0.55 ? 0 : l < -0.45 || a < 2 ? 2 : 1]);
  }
  const tips: [Pt, Pt] = [[0, 0], [0, 0]];
  const arms = () => {
    for (const i of [0, 1] as const) {
      const sh = on(TRUNK + 0.5, (i ? 1 : -1) * 8.5), [elbow, hand] = joint(sh, p.hands[i], ARM, p.elbows[i]);
      limb(sh, elbow, 3.9, 3.3, K.body);
      limb(elbow, hand, 3.2, 2.6, K.body);
      const q = Math.hypot(hand[0] - elbow[0], hand[1] - elbow[1]) || 1, d: Pt = [(hand[0] - elbow[0]) / q, (hand[1] - elbow[1]) / q];
      const past = (k: number): Pt => [hand[0] + d[0] * k, hand[1] + d[1] * k];
      limb(past(-3), past(-2), 3, 3.2, K.cuff);
      limb(hand, past(2.6), 3.9, 3.7, K.glove);
      tips[i] = pic(past(3));
    }
  };
  const head = () => {
    const h = on(TRUNK + (p.headOver ? 8 : 8.6), 0), t = (p.angle - Math.PI / 2) * 0.62, y = h[1] + (p.headOver ? 2 : 0);
    limb([h[0] + Math.sin(t) * 1.2, y - Math.cos(t) * 1.2], [h[0] - Math.sin(t) * 2, y + Math.cos(t) * 2], 5.4, 6.1, K.body);
  };
  if (p.headOver) { arms(); head(); } else { head(); arms(); }
  // A light edge round the outside, a seam where one part passes over another.
  const x0 = Math.max(1, Math.floor(mid[0] - 75)), x1 = Math.min(W - 2, Math.ceil(mid[0] + 75)), y0 = Math.max(1, Math.floor(mid[1] - 75)), y1 = Math.min(H - 2, Y0 + 8);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * W + x, own = partBuf[i], top = Math.max(partBuf[i + 1], partBuf[i - 1], partBuf[i + W], partBuf[i - W]);
    if (own) rect(c, top > own + 1 ? K.seam : inkBuf[i]!, x, y, 1, 1);
    else if (top) rect(c, K.edge, x, y, 1, 1);
  }
  return tips;
}

// ---------------------------------------------------------------- what the crowd says
const SAY: Record<MissKind, string[]> = {
  sky: ['He skied it!', "It's still going up", 'Row Z, mate', "That's in the car park", 'Someone call NASA'],
  over: ['He skied it!', 'Wrong sport, mate', "That's my pint gone", 'Row Z, mate'],
  bar: ['Bar needs a sit down', "Game's gone", 'Crossbar challenge!'],
  wide: ["It's gone", 'My nan scores that', "Game's gone", "Goal's over there!"],
  drag: ['Was that a pass?', 'My nan scores that', "Game's gone", 'Lovely back pass'],
  post: ["Paint's still wet", "Game's gone", 'Post: man of the match'],
};
/** Seconds after a miss that one fan speaks up. */
export const SAY_AFTER = 1.35;

export interface Scene {
  /** Draws the view `s` real seconds after the cut's hold began. */
  draw(c: Ctx, p: PenaltyView, s: number): void;
  /** The fan with something to say about a miss: where the bubble points (0..1 of the picture) and the words. */
  joke(p: PenaltyView): { x: number; y: number; text: string } | null;
}

/** Everything that stays the same from one penalty to the next, painted once. Colours: [main, second] of each club. */
export function makeScene(home: string[], away: string[], ballArt: Uint8ClampedArray, calm: boolean): Scene {
  const fans = seatFans(home, away);
  const quiet = layer((c) => paintCrowd(c, fans, 0, 'sit', 'sit', 0));
  const turf = layer(paintTurf), net = layer((c) => paintNet(c, null)), frame = layer(paintFrame);
  const confetti = Array.from({ length: 70 }, (_, i) => ({ x: rnd(i + 0.7) * W, y: rnd(i + 0.8), v: 40 + rnd(i + 0.9) * 50, p: rnd(i + 0.2) * 6, col: i % 4 }));
  const speaker = (p: PenaltyView): Fan | null => {
    if (p.end !== 'miss') return null;
    // away from the ball, just above the bar
    const pool = fans.filter((f) => !f.away && (f.row === 6 || f.row === 7) && (p.x < 0 ? f.x > 200 && f.x < 262 : f.x > 95 && f.x < 160));
    return pool[Math.floor(rnd(p.seed + 92.4) * pool.length)] ?? null;
  };

  return {
    joke(p) {
      const f = speaker(p), l = p.miss ? SAY[p.miss] : [];
      return f && l.length ? { x: (f.x + 3) / W, y: (f.y - 16) / H, text: l[Math.floor(rnd(p.seed + 77) * l.length)] } : null;
    },
    draw(c, p, s) {
      const kick = PENALTY.wipe / 2 + PENALTY.wait, t = s - kick, a = t - PENALTY.fly;
      const inGoal = p.end === 'goal' || p.end === 'beaten', wood = p.miss === 'post' || p.miss === 'bar';
      const b = ballAt(p, t), beat = calm ? 0 : Math.floor(s * 20) / 20; // figures move at 20 frames a second, like sprites
      const k = clamp((a - 0.12) * 4);
      const knock = !calm && a > 0 && a < 0.28 && p.end !== 'hold' && (p.end !== 'miss' || wood) ? 2 * (1 - a / 0.28) : 0;
      c.setTransform(1, 0, 0, 1, 0, 0);
      if (!k) c.drawImage(quiet, 0, 0);
      else {
        const theirs: Mood = inGoal ? 'joy' : p.end === 'rebound' ? 'up' : 'woe', others: Mood = inGoal ? 'woe' : p.end === 'rebound' ? 'up' : 'joy';
        paintCrowd(c, fans, beat, p.pen.team === 0 ? theirs : others, p.pen.team === 0 ? others : theirs, k);
      }
      const talker = a >= SAY_AFTER ? speaker(p) : null;
      if (talker) { rect(c, INK, talker.x - 3, talker.y - 15, 12, 20); paintFan(c, talker, beat, 'up', 1); }

      c.setTransform(1, 0, 0, 1, Math.round(Math.sin(a * 70) * knock), Math.round(Math.cos(a * 90) * knock));
      c.drawImage(turf, 0, 0);
      const ball = () => { if (b.held || b.gone) return; const q = at(b.x, b.y, b.d); paintBall(c, ballArt, q[0], q[1], ballRadius(q[2]), b.turn); };
      if (!b.held && !b.gone && !(b.behind && b.y > 2.6)) {
        const q = at(b.x, 0, b.d), h = Math.max(0, b.y - R), w = Math.max(2, (0.17 + Math.min(0.12, h * 0.05)) * q[2]);
        paintShadow(c, q[0], q[1], w, Math.max(1, w * 0.28), clamp(0.55 - h * 0.13, 0.15, 0.55));
      }
      if (b.behind && !inGoal) ball();
      if (inGoal && a > 0.1 && a < 2.2 && !calm) paintNet(c, [p.x, p.y], a - 0.1); else c.drawImage(net, 0, 0);
      c.drawImage(frame, 0, 0);
      if (b.behind && inGoal) ball();

      // He goes just before the ball is struck.
      const go = kick - 0.1, wait = waiting(Math.min(beat, go)), reach = clamp((beat - go) / (PENALTY.fly + 0.1));
      const pose = p.dive && s > go && !calm ? diving(wait, [p.dive.x * PX, p.dive.y * PX], reach, Math.max(0, beat - kick - PENALTY.fly), p.end === 'hold')
        : p.dive && calm && a >= 0 ? diving(wait, [p.dive.x * PX, p.dive.y * PX], 1, 1, p.end === 'hold') : wait;
      paintShadow(c, W / 2 + pose.hip[0] + (p.dive && s > go ? Math.sign(p.dive.x) * reach * 8 : 0), GROUND, 16 + reach * 8, 2, 0.45);
      const tips = paintKeeper(c, pose);
      if (b.held) paintBall(c, ballArt, (tips[0][0] + tips[1][0]) / 2, (tips[0][1] + tips[1][1]) / 2, ballRadius(PX), b.turn);
      else if (!b.behind) ball();

      if ((p.end === 'hold' || p.end === 'parry' || p.end === 'rebound' || wood) && a >= 0 && a < 0.16) { // the smack of it
        const q = at(p.x, p.y, LINE), r = 10 + Math.floor(a * 60);
        for (let i = 0; i < 8; i++) { const w = (i * Math.PI) / 4 + 0.2, z = i & 1 ? 2 : 3; rect(c, CREAM, q[0] + Math.cos(w) * r - 1, q[1] + Math.sin(w) * r - 1, z, z); }
      }
      if (t >= 0 && t < 0.35 && !calm) { // turf off the spot
        const q = at(0, 0, SPOT);
        for (let i = 0; i < 9; i++) { const w = rnd(i + 0.4) * 3.14, v = 26 + rnd(i) * 34; rect(c, i % 3 ? '#1f7350' : CREAM, q[0] + Math.cos(w) * v * t * 2, q[1] - Math.sin(w) * v * t * 2 + 150 * t * t, 2, 2); }
      }
      c.setTransform(1, 0, 0, 1, 0, 0);
      if (inGoal && k && !calm) {
        const own = p.pen.team === 0 ? home : away, cols = [own[0], own[1], CREAM, '#e9a426'];
        for (const f of confetti) {
          const y = f.y * -90 + (a - 0.12) * f.v * 1.6, flat = Math.sin(a * 9 + f.p) > 0;
          if (y > -4 && y < H) rect(c, cols[f.col], f.x + Math.sin(a * 4 + f.p) * 5, y, flat ? 3 : 2, flat ? 2 : 3);
        }
      }
    },
  };
}

/** Blocks closing in on the middle (k 0..1, closing) or opening from it, on a 36 x 24 canvas. */
export function drawWipe(c: Ctx, k: number, closing: boolean) {
  c.clearRect(0, 0, 36, 24);
  if (k <= 0) return;
  for (let y = 0; y < 12; y++) for (let x = 0; x < 18; x++) {
    const r = Math.hypot(x - 8.5, (y - 5.5) * 1.4) / 11.6, j = rnd(y * 18 + x) * 0.25;
    if (k * 1.35 > (closing ? 1.05 - r : r) + j) rect(c, INK, x * 2, y * 2, 2, 2);
  }
}
