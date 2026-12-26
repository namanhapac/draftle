// Live match types and timings shared by the server and the browser. Nothing
// here pulls in the engine, so the match page stays light.
import type { MatchEvent, SetPieceTakers, TeamSheet } from './engine/types.ts';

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
  /** Nobody was there at half-time: an assistant looks after the side until its manager makes a change. */
  assistant?: true;
  /** Someone on for a hurt player, and nothing else. Goes in at once: the match is held where he went down. */
  forHurt?: { out: string; in: string };
}
/** A hurt player whose manager is choosing who comes on; the match is held meanwhile. */
export interface InjuryHold {
  side: 'home' | 'away'; id: string;
  /** Match time he went down at. */
  t: number;
  /** When the choice runs out (server time). */
  until: string;
  /** Who can come on. */
  bench: string[];
  /** Chosen, and on his way. */
  on?: string;
}
export interface HalftimeChanges { home?: HalftimeChange | null; away?: HalftimeChange | null }

export interface LiveRow {
  fixture_id: string; game_id: string; phase: Phase; home_ready: boolean; away_ready: boolean;
  seed: number | null; home_sheet: TeamSheet | null; away_sheet: TeamSheet | null;
  ht_changes: HalftimeChanges; ht_home_ready: boolean; ht_away_ready: boolean;
  speed: LiveSpeed; anchor_vt: number; anchor_at: string | null; phase_at: string;
  /** Before kick-off: when the match starts without whoever isn't ready (null: it waits for both). */
  starts_at: string | null;
  /** Seconds left on that clock while it is on hold: a manager is in another match. */
  held_left?: number | null;
  /** The clock holds at anchor_vt while paused; paused_by is the side that paused. */
  paused: boolean; paused_by: 'home' | 'away' | null;
  /** Changes made during play from the team management button (half-time ones are in ht_changes). */
  changes: TimedChange[];
  /** The manager who has team management open (the match is held while they decide). */
  managing: 'home' | 'away' | null;
  /** The match is held for a substitution after an injury. */
  injury: InjuryHold | null;
  /** The engine the match kicked off on, read by the server only (null: the live one). */
  engine_version?: string | null;
}
export const LIVE_COLUMNS =
  'fixture_id, game_id, phase, home_ready, away_ready, seed, home_sheet, away_sheet, ht_changes, ht_home_ready, ht_away_ready, speed, anchor_vt, anchor_at, phase_at, paused, paused_by, changes, managing, starts_at, held_left, injury';
/** What the server reads: the same, plus the engine the match runs on. */
export const LIVE_SERVER_COLUMNS = `${LIVE_COLUMNS}, engine_version` as const;

/** Seconds managers get at half-time before either of them can restart the match. */
export const HALFTIME_LIMIT = 120;
/** Real seconds from both managers being ready to the kick-off: a 3-2-1 on the kick-off screen, then the pitch comes up. */
export const KICKOFF_LEAD = 6;
/** How long before the kick-off the screens go from the countdown to the pitch. */
export const KICKOFF_PITCH = 2.5;
/** Real seconds between a manager pressing play after a pause and the match going again. */
export const RESUME_COUNTDOWN = 2;
/** Seconds a manager gets to replace a hurt player. After that the team plays on without him; nobody is sent on for them. */
export const INJURY_LIMIT = 20;
/** Seconds past that before the match plays on, so a choice made at the last moment still gets through. */
export const INJURY_GRACE = 2;
/** Seconds a hold can last with nobody on the match page to end it, when others wait for the match. */
const INJURY_UNWATCHED = 40;

/** The next injury at or after a match time that a manager still has to choose a substitute for. */
export function openInjury(events: MatchEvent[], from: number): MatchEvent | null {
  return events.find((e) => e.choice && e.t! >= from && !events.some((s) => s.kind === 'sub' && s.subOut === e.players[0])) ?? null;
}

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

// ---------------------------------------------------------------- matches left standing

// A match can hold up other people: the next matchday waits for all of them. So when another
// manager in the game is waiting, a match that nobody moves on moves on by itself. A match
// that holds nobody up (a quick game, or you against bots) can stay paused for as long as you like.

/** Seconds a manager gets to press Ready, once someone is waiting, before the match starts without them. */
export const READY_LIMIT = 300;
/**
 * Seconds past that time after which nobody can have had the game open. The wait then begins again,
 * so a manager who opens the game the next day still gets the full time to press Ready.
 */
export const READY_STALE = 180;
/** Seconds a match that others wait for can stay paused before it plays on. */
export const PAUSE_LIMIT = 300;
/** Seconds after the half-time clock runs out before it restarts without the managers (their own screens go first). */
export const HALFTIME_GRACE = 20;
/** Real seconds a half can take at most, goal replays included. An open screen reports the whistle well before. */
export const HALF_LIMIT: Record<LiveSpeed, number> = { slow: 600, normal: 360, fast: 240 };

/** The part of a live match that says when it is due to move on. */
export type LiveClock = Pick<LiveRow, 'phase' | 'paused' | 'speed' | 'anchor_at' | 'phase_at' | 'starts_at'> & { injury?: InjuryHold | null };

/** When a match that others wait for moves on by itself (ms), or null while nothing is due. */
export function movesOnAt(l: LiveClock): number | null {
  if (l.phase === 'pregame') return l.starts_at ? Date.parse(l.starts_at) : null;
  if (l.phase === 'halftime') return Date.parse(l.phase_at) + (HALFTIME_LIMIT + HALFTIME_GRACE) * 1000;
  if (l.phase !== 'first_half' && l.phase !== 'second_half') return null;
  if (l.injury) return Date.parse(l.injury.until) + (INJURY_UNWATCHED - INJURY_LIMIT) * 1000;
  const from = Date.parse(l.anchor_at ?? l.phase_at);
  return from + (l.paused ? PAUSE_LIMIT : HALF_LIMIT[l.speed]) * 1000;
}

/** Whether another person in the game waits for this match: anyone managing a club that isn't in it. */
export function holdsUpOthers(clubs: { id: string; owner_id: string | null; is_bot: boolean }[], f: { home_club_id: string; away_club_id: string }): boolean {
  return clubs.some((c) => !!c.owner_id && !c.is_bot && c.id !== f.home_club_id && c.id !== f.away_club_id);
}
