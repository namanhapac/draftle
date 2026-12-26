import 'server-only';
import type { createAdminClient } from '@/lib/supabase/admin';
import { unpackReplay } from '../engine/match-view.ts';
import { buildPacing, isPenaltyView, matchCuts } from '../engine/pacing.ts';
import { makeTimeline } from '../engine/timeline.ts';
import type { LiveRow } from '../live-shared.ts';
import { replayKey } from './replay.ts';
import { inputFromLive, readReplay } from './replay-store.ts';

// Where a live match stands right now, for screens that don't show it: the score and the minute.
// The match is already played out in its replay; this only says what everyone watching has seen.

type Admin = ReturnType<typeof createAdminClient>;
export interface LiveScore { score: [number, number]; minute: string; whistle: boolean }

interface Reel { timeline: ReturnType<typeof makeTimeline>; minuteAt: (vt: number) => number; goals: { team: 0 | 1; t: number }[]; htT: number; lastT: number }
const reels = new Map<string, Promise<Reel>>();

async function load(admin: Admin, live: LiveRow, input: NonNullable<ReturnType<typeof inputFromLive>>): Promise<Reel> {
  const m = unpackReplay(await readReplay(admin, live.game_id, live.fixture_id, input));
  const htT = m.events.find((e) => e.kind === 'halftime')?.t ?? 0;
  const cuts = matchCuts(m, htT);
  const pacing = buildPacing(m.events, m.frames, m.setPieces, m.firstHalfOnly);
  // only the clock is kept, not the players' positions
  const clock = m.frames.map((f) => Float32Array.of(f[0], f[7]));
  const shown = new Map(cuts.filter(isPenaltyView).map((c) => [c.pen, c.back]));
  return {
    timeline: makeTimeline(clock, pacing, cuts), htT, lastT: clock[clock.length - 1][0],
    minuteAt: (vt) => { let lo = 0, hi = clock.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (clock[mid][0] <= vt) lo = mid; else hi = mid - 1; } return clock[lo][1]; },
    goals: m.events.filter((e) => e.kind === 'goal').map((e) => ({ team: e.team, t: shown.get(e) ?? e.tEnd ?? e.t ?? 0 })),
  };
}

/** The score and minute of a live match now, or null when it isn't being played. */
export async function liveState(admin: Admin, live: LiveRow, now = Date.now()): Promise<LiveScore | null> {
  if (live.phase !== 'first_half' && live.phase !== 'halftime' && live.phase !== 'second_half') return null;
  const second = live.phase === 'second_half';
  const input = inputFromLive(live, second ? 'final' : 'first');
  if (!input) return null;
  const key = `${live.fixture_id}:${second}:${replayKey(input)}`;
  let reel = reels.get(key);
  if (!reel) {
    reel = load(admin, live, input);
    reels.set(key, reel);
    reel.catch(() => reels.delete(key));
    if (reels.size > 30) reels.delete(reels.keys().next().value!);
  }
  const r = await reel;
  const end = second ? r.lastT : r.htT;
  let vt = end;
  if (live.phase !== 'halftime') {
    const since = live.paused ? 0 : Math.max(0, now - Date.parse(live.anchor_at ?? live.phase_at)) / 1000;
    vt = Math.min(end, live.paused ? live.anchor_vt : r.timeline.vtOf(r.timeline.realOf(live.anchor_vt, live.speed) + since, live.speed));
  }
  const seen = r.goals.filter((g) => g.t <= vt);
  const min = Math.max(1, Math.ceil(r.minuteAt(vt)));
  const minute = live.phase === 'halftime' ? 'HT' : second ? (min > 90 ? "90+'" : `${Math.max(46, min)}'`) : min > 45 ? "45+'" : `${min}'`;
  return { score: [seen.filter((g) => g.team === 0).length, seen.filter((g) => g.team === 1).length], minute, whistle: live.phase !== 'halftime' && vt >= end };
}
