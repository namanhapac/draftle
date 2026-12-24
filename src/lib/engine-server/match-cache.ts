// Remembers matches part-way through, so a change late in a match doesn't mean
// playing it all again. The engine is deterministic: carrying on from a copy
// gives exactly the match a run from kick-off gives. Copies live in this
// server's memory only; a server without them plays the match from the start.
import { createHash } from 'node:crypto';
import { FORMATIONS } from '../engine/formations.ts';
import { Rng } from '../engine/rng.ts';
import { SpatialMatch } from '../engine/spatial.ts';
import type { TeamSheet } from '../engine/types.ts';

/** A match as it stood at one moment. */
export interface Snapshot {
  t: number;
  /** Where it stood: first half, exactly at the half-time whistle, or second half. */
  at: 'first' | 'whistle' | 'second';
  /** The changes that had gone in, as stable JSON, and how each one went. */
  sig: string;
  results: (string | null)[];
  m: SpatialMatch;
  /** Frames never change once drawn, so copies share them: the list, and how many there were. */
  frames: Float32Array[];
  count: number;
}

// Enough for a few full matchdays (4 matches each) being played at once.
const MATCHES = 12;
const PER_MATCH = 48;
const cache = new Map<string, Snapshot[]>();

// Formation slots are compared by identity all over the engine: copies keep the originals.
const shared = new Set<unknown>(Object.values(FORMATIONS).flat());

function cannot(v: object): never {
  throw new Error(`A ${v.constructor?.name} in the match state`);
}

/** A deep copy that keeps classes, and keeps two references to one thing as one thing. Throws on anything it can't copy. */
function copy(v: unknown, seen: Map<unknown, unknown>, share: ReadonlySet<unknown>): unknown {
  if (typeof v === 'function') throw new Error('A function in the match state');
  if (v === null || typeof v !== 'object' || share.has(v)) return v;
  const had = seen.get(v);
  if (had) return had;
  const keep = <T>(o: T) => { seen.set(v, o); return o; };
  if (Array.isArray(v)) {
    const out = keep(new Array(v.length));
    for (let i = 0; i < v.length; i++) out[i] = copy(v[i], seen, share);
    return out;
  }
  if (v instanceof Map) {
    const out = keep(new Map());
    for (const [k, x] of v) out.set(copy(k, seen, share), copy(x, seen, share));
    return out;
  }
  if (v instanceof Set) {
    const out = keep(new Set());
    for (const x of v) out.add(copy(x, seen, share));
    return out;
  }
  // only ever scratch space, looked up again when missing
  if (v instanceof WeakMap) return keep(new WeakMap());
  if (ArrayBuffer.isView(v)) return keep((v as Float32Array).slice());
  // Made the way the original was, so the engine runs as fast on the copy as on the original.
  const out = keep((v instanceof SpatialMatch ? new SpatialMatch(v.teams[0], v.teams[1], v.opts)
    : v instanceof Rng ? new Rng(1)
    : Object.getPrototypeOf(v) === Object.prototype ? { ...v } : cannot(v)) as Record<string, unknown>);
  for (const k of Object.keys(v)) out[k] = copy((v as Record<string, unknown>)[k], seen, share);
  return out;
}

function copyMatch(m: SpatialMatch, frames: Float32Array[]): SpatialMatch {
  // the sheets are only read, and hold every player
  const share = new Set<unknown>([...shared, ...m.teams, ...m.teams.flatMap((t) => t.players)]);
  return copy(m, new Map<unknown, unknown>([[m.frames, frames]]), share) as SpatialMatch;
}

/** JSON with keys in a set order: the database hands objects back with theirs rearranged. */
export function stableJson(v: unknown): string {
  return JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
}

export function matchKey(home: TeamSheet, away: TeamSheet, seed: number, version: string | undefined): string {
  return createHash('sha256').update(stableJson([version, seed, home, away])).digest('hex');
}

/** Keeps a copy of the match as it stands now. */
export function remember(key: string, m: SpatialMatch, at: Snapshot['at'], sig: string, results: (string | null)[]) {
  if (m.isFinished) return;
  const list = cache.get(key) ?? [];
  cache.delete(key); // back in as the latest used
  cache.set(key, list);
  if (!list.some((s) => s.t === m.t && s.at === at && s.sig === sig)) {
    try {
      list.push({ t: m.t, at, sig, results: [...results], m: copyMatch(m, []), frames: m.frames, count: m.frames.length });
    } catch (e) {
      console.error('match state not kept', e);
      return;
    }
    if (list.length > PER_MATCH) list.shift();
  }
  while (cache.size > MATCHES) cache.delete(cache.keys().next().value!);
}

/** The latest remembered moment that fits, as a match to carry on with. */
export function recall(key: string, fits: (s: Snapshot) => boolean): (Omit<Snapshot, 'frames' | 'count'>) | null {
  let best: Snapshot | null = null;
  for (const s of cache.get(key) ?? []) if (fits(s) && (!best || s.t > best.t || (s.t === best.t && s.sig.length > best.sig.length))) best = s;
  if (!best) return null;
  return { ...best, results: [...best.results], m: copyMatch(best.m, best.frames.slice(0, best.count)) };
}

export function forgetAll() { cache.clear(); }
