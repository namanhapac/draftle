// A played (or playing) match as the browser sees it. The server simulates the
// match once and stores it as a compact replay: the event ledger, ball flights,
// set pieces and every frame of positions. The browser downloads that and only
// draws it, so it never runs the engine. The server's SpatialMatch has the same
// shape, so the same code reads either.
import { gunzipSync, gzipSync } from 'fflate';
import type { BallFlight, SetPiece } from './spatial.ts';
import type { MatchEvent, Mentality, Player, SetPieceTakers, Slot, TeamSheet } from './types.ts';

/** Frame layout (see FRAME_HEAD in spatial.ts): t, ballX, ballY, ballZ, ownerIdx, state, poss, minute, then x,y per roster player (NaN off the pitch). */
export const FRAME_HEAD = 8;
const HEAD = FRAME_HEAD;

/** What the viewer, commentary and ratings read from a match. */
export interface MatchView {
  readonly teams: [TeamSheet, TeamSheet];
  readonly roster: string[];
  readonly frames: ArrayLike<number>[];
  readonly events: MatchEvent[];
  readonly flights: BallFlight[];
  readonly setPieces: SetPiece[];
  readonly score: [number, number];
  readonly byId: Map<string, Player>;
  /** The first half only (a live match before half-time). */
  readonly firstHalfOnly?: boolean;
  teamOf(id: string): 0 | 1;
  /** Formation at the end of the replay. */
  formationOf(team: 0 | 1): string;
  /** Formation at match time t. */
  formationAt(team: 0 | 1, t: number): string;
  /** The slot a player stood in at match time t, or the last one he had if he has gone off. */
  slotAt(id: string, t: number): { slot: Slot | null; last: Slot | null };
  /** Goalkeeper on the pitch at the end of the replay. */
  keeperOf(team: 0 | 1): string | null;
  score0At(e: MatchEvent): number;
  score1At(e: MatchEvent): number;
  onPitchAt(e: MatchEvent): number;
}

/** One side at the half-time whistle, for the half-time screen. */
export interface HalftimeSide {
  formation: string;
  /** On the pitch, in formation slot order. */
  xi: string[];
  duties: string[];
  mentality: Mentality;
  tactics: { pressing: string; tempo: string; width: string; line: string };
  /** Set-piece takers the manager chose (missing in replays from before 2026-12-24). */
  takers?: SetPieceTakers;
  /** Bench players who can still come on. */
  available: string[];
  subsUsed: number;
  /** The five talk lines on offer and how each would land (team lift, each player's). */
  talks: { id: string; text: string; own: boolean; lift: number; players: Record<string, number> }[];
}
export interface HalftimeState { score: [number, number]; sides: [HalftimeSide, HalftimeSide] }

/** Everything in a replay except the frames. */
export interface ReplayHeader {
  v: 1;
  engine: string;
  teams: [TeamSheet, TeamSheet];
  roster: string[];
  events: MatchEvent[];
  flights: BallFlight[];
  setPieces: SetPiece[];
  score: [number, number];
  formations: [string, string];
  keepers: [string | null, string | null];
  /** Who stood where, and when (kick-off, shape changes, subs, injuries, red cards). */
  slotLog: { t: number; id: string; slot: Slot | null }[];
  formationLog: { t: number; team: 0 | 1; formation: string }[];
  /** Only in the replay that plays the first half of a live match. */
  ht?: HalftimeState | null;
  /** The first half only. */
  half?: boolean;
  frameCount: number;
  stride: number;
}

// ---------------------------------------------------------------- frames codec

// Fixed-point scale per frame column: time in quarter seconds, positions in
// 10 cm, the minute in hundredths. Each column is stored as deltas from the
// previous frame (zigzag varints), which gzip squeezes to a few hundred KB.
const SCALE = [4, 10, 10, 10, 1, 1, 1, 100];
const OFF = -32768; // a player off the pitch (NaN)
const scaleOf = (c: number) => (c < HEAD ? SCALE[c] : 10);

function encodeFrames(frames: ArrayLike<number>[], stride: number): Uint8Array {
  const n = frames.length;
  let buf = new Uint8Array(n * stride * 2 + 16);
  let at = 0;
  const put = (d: number) => {
    if (at + 5 > buf.length) { const b = new Uint8Array(buf.length * 2); b.set(buf); buf = b; }
    let z = d >= 0 ? d * 2 : -d * 2 - 1;
    while (z >= 128) { buf[at++] = (z & 127) | 128; z = Math.floor(z / 128); }
    buf[at++] = z;
  };
  for (let c = 0; c < stride; c++) {
    const s = scaleOf(c);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      const v = frames[i][c];
      const q = Number.isNaN(v) ? OFF : Math.round(v * s);
      put(q - prev);
      prev = q;
    }
  }
  return buf.subarray(0, at);
}

function decodeFrames(bytes: Uint8Array, n: number, stride: number): Float32Array[] {
  const all = new Float32Array(n * stride);
  let at = 0;
  for (let c = 0; c < stride; c++) {
    const inv = 1 / scaleOf(c);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      let z = 0, mul = 1, b: number;
      do { b = bytes[at++]; z += (b & 127) * mul; mul *= 128; } while (b & 128);
      prev += z % 2 ? -(z + 1) / 2 : z / 2;
      all[i * stride + c] = prev === OFF ? NaN : prev * inv;
    }
  }
  const out: Float32Array[] = new Array(n);
  for (let i = 0; i < n; i++) out[i] = all.subarray(i * stride, (i + 1) * stride);
  return out;
}

/** Header (JSON) + frames, gzipped into one file. The server passes its own (faster) gzip. */
export function packReplay(header: Omit<ReplayHeader, 'frameCount' | 'stride' | 'v'>, frames: ArrayLike<number>[], stride: number, gzip: (b: Uint8Array) => Uint8Array = (b) => gzipSync(b, { level: 6 })): Uint8Array {
  const full: ReplayHeader = { v: 1, ...header, frameCount: frames.length, stride };
  const json = new TextEncoder().encode(JSON.stringify(full));
  const body = encodeFrames(frames, stride);
  const raw = new Uint8Array(4 + json.length + body.length);
  new DataView(raw.buffer).setUint32(0, json.length);
  raw.set(json, 4);
  raw.set(body, 4 + json.length);
  return gzip(raw);
}

export function unpackReplay(gz: Uint8Array): ReplayMatch {
  const raw = gunzipSync(gz);
  const len = new DataView(raw.buffer, raw.byteOffset).getUint32(0);
  const header = JSON.parse(new TextDecoder().decode(raw.subarray(4, 4 + len))) as ReplayHeader;
  if (header.v !== 1) throw new Error(`Unknown replay format ${header.v}`);
  const frames = decodeFrames(raw.subarray(4 + len), header.frameCount, header.stride);
  return new ReplayMatch(header, frames);
}

/** A stored replay, read back. */
export class ReplayMatch implements MatchView {
  readonly teams: [TeamSheet, TeamSheet];
  readonly roster: string[];
  readonly events: MatchEvent[];
  readonly flights: BallFlight[];
  readonly setPieces: SetPiece[];
  readonly score: [number, number];
  readonly byId = new Map<string, Player>();
  readonly ht: HalftimeState | null;
  /** The first half only. */
  readonly firstHalfOnly: boolean;
  readonly engine: string;
  private side = new Map<string, 0 | 1>();
  private formations: [string, string];
  private keepers: [string | null, string | null];
  private slotLog: ReplayHeader['slotLog'];
  private formationLog: ReplayHeader['formationLog'];

  readonly frames: Float32Array[];

  constructor(h: ReplayHeader, frames: Float32Array[]) {
    this.frames = frames;
    this.teams = h.teams;
    this.roster = h.roster;
    this.events = h.events;
    this.flights = h.flights;
    this.setPieces = h.setPieces;
    this.score = h.score;
    this.formations = h.formations;
    this.keepers = h.keepers;
    this.slotLog = h.slotLog;
    this.formationLog = h.formationLog;
    this.ht = h.ht ?? null;
    this.firstHalfOnly = !!h.half;
    this.engine = h.engine;
    h.teams.forEach((t, i) => t.players.forEach((p) => { this.byId.set(p.id, p); this.side.set(p.id, i as 0 | 1); }));
  }
  teamOf(id: string) { return this.side.get(id) ?? 0; }
  formationOf(team: 0 | 1) { return this.formations[team]; }
  keeperOf(team: 0 | 1) { return this.keepers[team]; }
  formationAt(team: 0 | 1, t: number) {
    let f = this.formations[team];
    for (const x of this.formationLog) if (x.team === team && x.t <= t) f = x.formation;
    return f;
  }
  slotAt(id: string, t: number) {
    let slot: Slot | null = null, last: Slot | null = null;
    for (const x of this.slotLog) {
      if (x.id !== id || x.t > t) continue;
      slot = x.slot;
      if (x.slot) last = x.slot;
    }
    return { slot, last };
  }
  score0At(e: MatchEvent) { return goalsUpTo(this.events, e, 0); }
  score1At(e: MatchEvent) { return goalsUpTo(this.events, e, 1); }
  onPitchAt(e: MatchEvent) {
    let reds = 0;
    for (const x of this.events) {
      if (x.kind === 'red' && x.team === e.team) reds++;
      if (x === e) break;
    }
    return 11 - reds;
  }
}

function goalsUpTo(events: MatchEvent[], e: MatchEvent, t: 0 | 1) {
  let g = 0;
  for (const x of events) {
    if (x.kind === 'goal' && x.team === t) g++;
    if (x === e) break;
  }
  return g;
}

// ---------------------------------------------------------------- ratings

/** Ratings so far, from what each player has done up to match time vt. */
export function liveRatings(m: MatchView, vt: number, finalLines?: { id: string; rating: number | null }[]): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const end = m.events.find((e) => e.kind === 'fulltime')?.t ?? Infinity;
  if (vt >= end && finalLines) {
    for (const l of finalLines) out.set(l.id, l.rating);
    return out;
  }
  const seen = m.events.filter((e) => (e.tEnd ?? e.t ?? 0) <= vt);
  const score = [0, 0];
  const goals = new Map<string, number>();
  const assists = new Map<string, number>();
  const shots = new Map<string, [number, number]>();
  const saves = new Map<string, number>();
  const cards = new Map<string, number>();
  const conceded = [0, 0];
  const bump = (mp: Map<string, number>, id: string | undefined | null, by = 1) => id && mp.set(id, (mp.get(id) ?? 0) + by);
  for (const e of seen) {
    if (e.shot) {
      const s = shots.get(e.players[0]) ?? [0, 0];
      s[0]++; if (e.shot.onTarget) s[1]++;
      shots.set(e.players[0], s);
      if (e.shot.outcome === 'goal') {
        bump(goals, e.players[0]); bump(assists, e.shot.assist);
        score[e.team]++; conceded[e.team === 0 ? 1 : 0]++;
      } else if (e.shot.onTarget) {
        bump(saves, m.keeperOf(e.team === 0 ? 1 : 0));
      }
    }
    if (e.kind === 'yellow') bump(cards, e.players[0], 0.3);
    if (e.kind === 'red') bump(cards, e.players[0], 1.2);
  }
  // on-pitch spells so far, from sub events
  const minuteNow = Math.min(90, vt / 60);
  const subs = seen.filter((e) => e.kind === 'sub');
  for (const id of m.roster) {
    const team = m.teamOf(id);
    const started = (m.teams[team].startingXI as string[]).includes(id);
    const cameOn = subs.find((e) => e.players[0] === id);
    const wentOff = subs.find((e) => e.subOut === id) ?? seen.find((e) => (e.kind === 'red' || e.kind === 'injury') && e.players[0] === id);
    if (!started && !cameOn) { out.set(id, null); continue; }
    const p = m.byId.get(id)!;
    const isGk = p.roles[0] === 'GK';
    const isDef = ['CB', 'LB', 'RB'].includes(p.roles[0]);
    const g = goals.get(id) ?? 0;
    const [sh, ot] = shots.get(id) ?? [0, 0];
    let r = 6.3 + g * (isDef ? 1.2 : 1.0) + (assists.get(id) ?? 0) * 0.6 + (ot - g) * 0.08 - Math.max(0, sh - ot - 2) * 0.05;
    r += (saves.get(id) ?? 0) * 0.22 - (cards.get(id) ?? 0);
    const share = Math.min(1, minuteNow / 90);
    if (isGk || isDef) r += conceded[team] === 0 ? 0.5 * share : -0.25 * conceded[team];
    r += Math.sign(score[team] - score[team === 0 ? 1 : 0]) * 0.25 * share;
    const from = cameOn ? (cameOn.minute ?? 45) : 0;
    const to = wentOff ? (wentOff.minute ?? 90) : minuteNow;
    const w = Math.min(1, Math.max(0, to - from) / 60);
    r = 6.5 + (r - 6.5) * Math.max(0.3, w);
    out.set(id, Math.round(Math.max(3, Math.min(10, r)) * 10) / 10);
  }
  return out;
}
