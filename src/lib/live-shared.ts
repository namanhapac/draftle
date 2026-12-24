// Live match types and timings shared by the server and the browser. Nothing
// here pulls in the engine, so the match page stays light.
import type { SetPieceTakers, TeamSheet } from './engine/types.ts';

export type Phase = 'pregame' | 'first_half' | 'halftime' | 'second_half' | 'done';
export type LiveSpeed = 'slow' | 'normal' | 'fast';

/**
 * What a manager changed at half-time. xi is in formation slot order; a change
 * can be just a team talk (talk = a line id from engine/talks.ts) with no xi.
 */
export interface HalftimeChange {
  formation?: string;
  xi?: string[];
  roles?: string[];
  mentality?: string;
  tactics?: Record<string, string>;
  takers?: SetPieceTakers;
  talk?: string | null;
}
export interface HalftimeChanges { home?: HalftimeChange | null; away?: HalftimeChange | null }

export interface LiveRow {
  fixture_id: string; game_id: string; phase: Phase; home_ready: boolean; away_ready: boolean;
  seed: number | null; home_sheet: TeamSheet | null; away_sheet: TeamSheet | null;
  ht_changes: HalftimeChanges; ht_home_ready: boolean; ht_away_ready: boolean;
  speed: LiveSpeed; anchor_vt: number; anchor_at: string | null; phase_at: string;
  /** The clock holds at anchor_vt while paused; paused_by is the side that paused (null at kick-off). */
  paused: boolean; paused_by: 'home' | 'away' | null;
  /** Changes made during play from the team management button (half-time ones are in ht_changes). */
  changes: TimedChange[];
  /** The manager who has team management open (the match is held while they decide). */
  managing: 'home' | 'away' | null;
  /** The engine the match kicked off on, read by the server only (null: the live one). */
  engine_version?: string | null;
}
export const LIVE_COLUMNS =
  'fixture_id, game_id, phase, home_ready, away_ready, seed, home_sheet, away_sheet, ht_changes, ht_home_ready, ht_away_ready, speed, anchor_vt, anchor_at, phase_at, paused, paused_by, changes, managing';
/** What the server reads: the same, plus the engine the match runs on. */
export const LIVE_SERVER_COLUMNS = `${LIVE_COLUMNS}, engine_version` as const;

/** Seconds managers get at half-time before either of them can restart the match. */
export const HALFTIME_LIMIT = 120;
/** Real seconds between a manager pressing play at 0' and the kick-off. */
export const KICKOFF_COUNTDOWN = 3;
/** Real seconds between a manager pressing play after a pause and the match going again. */
export const RESUME_COUNTDOWN = 2;

/**
 * A manager's change at a point in the match: at = match seconds, or 'ht' for
 * the half-time whistle. Tactics, shape and subs all go in at the first
 * stoppage from then, so a change can be made at any minute and the rest of
 * the match re-simulated from there.
 */
export interface TimedChange {
  at: number | 'ht'; side: 'home' | 'away'; change: HalftimeChange;
  /** Which half a change made during play belongs to (a first-half change in stoppage time can be past 45:00). */
  half?: 1 | 2;
}

/** Half-time changes as timed changes (home first, as they have always gone in). */
export function timedFromHalftime(c: HalftimeChanges | null | undefined): TimedChange[] {
  const out: TimedChange[] = [];
  if (c?.home) out.push({ at: 'ht', side: 'home', change: c.home });
  if (c?.away) out.push({ at: 'ht', side: 'away', change: c.away });
  return out;
}

/** Every change of a match, in-play and half-time, as one list for the engine. */
export function allChanges(inPlay: TimedChange[] | null | undefined, ht: HalftimeChanges | null | undefined): TimedChange[] {
  return [...(inPlay ?? []), ...timedFromHalftime(ht)];
}
