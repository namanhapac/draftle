// Live matches: shared by the server (which decides results) and the browser
// (which redraws them). A live match is the stored seed + team sheets, plus the
// changes each manager made at half-time. The engine is deterministic, so
// running to half-time, applying the same changes and carrying on gives every
// screen the same match.
import { FORMATIONS } from '../engine/formations.ts';
import { SpatialMatch } from '../engine/spatial.ts';
import { playerLines, teamStats } from '../engine/stats.ts';
import type { Match } from '../engine/engine.ts';
import type { Mentality, TeamSheet } from '../engine/types.ts';
import { TACTIC_OPTIONS } from './sheet.ts';
import { versionOpts } from './run.ts';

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
}
export const LIVE_COLUMNS =
  'fixture_id, game_id, phase, home_ready, away_ready, seed, home_sheet, away_sheet, ht_changes, ht_home_ready, ht_away_ready, speed, anchor_vt, anchor_at, phase_at, paused, paused_by';

/** Seconds managers get at half-time before either of them can restart the match. */
export const HALFTIME_LIMIT = 120;
/** Real seconds between a manager pressing play at 0' and the kick-off. */
export const KICKOFF_COUNTDOWN = 3;
/** Real seconds between a manager pressing play after a pause and the match going again. */
export const RESUME_COUNTDOWN = 2;
const MENTALITIES: Mentality[] = ['defensive', 'balanced', 'attacking'];

/** The team on the pitch now, in formation slot order (empty slots dropped, e.g. after a red card). */
export function currentXI(m: SpatialMatch, team: 0 | 1): string[] {
  const slots = FORMATIONS[m.formationOf(team)];
  const on = m.onPitch(team);
  return on
    .map((o) => ({ id: o.player.id, i: slots.indexOf(o.slot) }))
    .sort((a, b) => a.i - b.i)
    .map((o) => o.id);
}

/** Players who can still come on: on the bench, never appeared, not sent off or hurt. */
export function availableSubs(m: SpatialMatch, team: 0 | 1): string[] {
  const out: string[] = [];
  for (const st of m.states.values()) if (st.team === team && !st.slot && !st.appeared && !st.sentOff && !st.injured) out.push(st.id);
  return out;
}

/** Applies one side's half-time changes. Returns an error message, or null when it all went in. */
export function applyChange(m: SpatialMatch, team: 0 | 1, ch: HalftimeChange): string | null {
  if (ch.talk && !m.teamTalk(team, ch.talk)) return 'Unknown team talk';
  if (!ch.xi) return null;
  if (MENTALITIES.includes(ch.mentality as Mentality)) m.setMentality(team, ch.mentality as Mentality);
  const tac: Record<string, string> = {};
  for (const [k, opts] of Object.entries(TACTIC_OPTIONS)) {
    const v = ch.tactics?.[k];
    if (v && (opts as readonly string[]).includes(v)) tac[k] = v;
  }
  m.setTactics(team, tac);

  const now = currentXI(m, team);
  if (!Array.isArray(ch.xi) || ch.xi.length !== now.length || new Set(ch.xi).size !== ch.xi.length) return 'The team must have the same number of players on the pitch';
  const onNow = new Set(now);
  const incoming = ch.xi.filter((id) => !onNow.has(id));
  const staying = new Set(ch.xi);
  const outgoing = now.filter((id) => !staying.has(id));
  if (incoming.length !== outgoing.length) return 'Each substitute needs someone to come off';
  // pair a sub with whoever held his slot before, if that player is coming off
  const left = [...outgoing];
  for (const inId of incoming) {
    const was = now[ch.xi.indexOf(inId)];
    const outId = was && left.includes(was) ? was : left[0];
    left.splice(left.indexOf(outId), 1);
    if (!m.substitute(team, outId, inId)) return 'That substitution is not allowed (no subs left, or the player cannot come on)';
  }
  if (ch.formation && FORMATIONS[ch.formation] && ch.xi.length === 11) {
    if (!m.setShape(team, ch.formation, ch.xi, ch.roles)) return 'That formation could not be set';
  } else if (ch.xi.join() !== currentXI(m, team).join()) {
    // ten men (or fewer): keep the shape, but put players where they were asked
    m.setShape(team, m.formationOf(team), ch.xi, ch.roles);
  }
  return null;
}

/**
 * Runs a live match from its seed. stopAtHalftime leaves it at the whistle; otherwise
 * the half-time changes go in and it runs to the end.
 */
export function runLive(home: TeamSheet, away: TeamSheet, seed: number, changes: HalftimeChanges | null | undefined, stopAtHalftime = false, version?: string) {
  const m = new SpatialMatch(structuredClone(home), structuredClone(away), { seed, homeAdvantage: true, autoSubs: true, ...versionOpts(version) }).runToHalftime();
  if (stopAtHalftime || m.isFinished) return m;
  if (changes?.home) applyChange(m, 0, changes.home);
  if (changes?.away) applyChange(m, 1, changes.away);
  return m.run();
}

export function resultOf(m: SpatialMatch) {
  const asLedger = m as unknown as Match;
  return {
    score: [m.score[0], m.score[1]] as [number, number],
    events: m.events.map((e) => ({ ...e, text: undefined })),
    stats: teamStats(asLedger),
    playerLines: playerLines(asLedger),
  };
}

/** Ratings so far, from what each player has done up to match time vt. */
export function liveRatings(m: SpatialMatch, vt: number, finalLines?: { id: string; rating: number | null }[]): Map<string, number | null> {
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
  const bump = (mp: Map<string, number>, id: string | undefined, by = 1) => id && mp.set(id, (mp.get(id) ?? 0) + by);
  for (const e of seen) {
    if (e.shot) {
      const s = shots.get(e.players[0]) ?? [0, 0];
      s[0]++; if (e.shot.onTarget) s[1]++;
      shots.set(e.players[0], s);
      if (e.shot.outcome === 'goal') {
        bump(goals, e.players[0]); bump(assists, e.shot.assist);
        score[e.team]++; conceded[e.team === 0 ? 1 : 0]++;
      } else if (e.shot.onTarget) {
        const keeper = [...m.states.values()].find((s) => s.team !== e.team && s.slot?.role === 'GK');
        bump(saves, keeper?.id);
      }
    }
    if (e.kind === 'yellow') bump(cards, e.players[0], 0.3);
    if (e.kind === 'red') bump(cards, e.players[0], 1.2);
  }
  // on-pitch spells so far, from sub events
  const minuteNow = Math.min(90, vt / 60);
  const subs = seen.filter((e) => e.kind === 'sub');
  for (const st of m.states.values()) {
    const started = (m.teams[st.team].startingXI as string[]).includes(st.id);
    const cameOn = subs.find((e) => e.players[0] === st.id);
    const wentOff = subs.find((e) => e.subOut === st.id) ?? seen.find((e) => (e.kind === 'red' || e.kind === 'injury') && e.players[0] === st.id);
    if (!started && !cameOn) { out.set(st.id, null); continue; }
    const p = m.byId.get(st.id)!;
    const isGk = p.roles[0] === 'GK';
    const isDef = ['CB', 'LB', 'RB'].includes(p.roles[0]);
    const g = goals.get(st.id) ?? 0;
    const [sh, ot] = shots.get(st.id) ?? [0, 0];
    let r = 6.3 + g * (isDef ? 1.2 : 1.0) + (assists.get(st.id) ?? 0) * 0.6 + (ot - g) * 0.08 - Math.max(0, sh - ot - 2) * 0.05;
    r += (saves.get(st.id) ?? 0) * 0.22 - (cards.get(st.id) ?? 0);
    const share = Math.min(1, minuteNow / 90);
    if (isGk || isDef) r += conceded[st.team] === 0 ? 0.5 * share : -0.25 * conceded[st.team];
    r += Math.sign(score[st.team] - score[st.team === 0 ? 1 : 0]) * 0.25 * share;
    const from = cameOn ? (cameOn.minute ?? 45) : 0;
    const to = wentOff ? (wentOff.minute ?? 90) : minuteNow;
    const w = Math.min(1, Math.max(0, to - from) / 60);
    r = 6.5 + (r - 6.5) * Math.max(0.3, w);
    out.set(st.id, Math.round(Math.max(3, Math.min(10, r)) * 10) / 10);
  }
  return out;
}
