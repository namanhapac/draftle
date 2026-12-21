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

export {
  HALFTIME_LIMIT, KICKOFF_COUNTDOWN, LIVE_COLUMNS, RESUME_COUNTDOWN,
  timedFromHalftime, type HalftimeChange, type HalftimeChanges, type LiveRow, type LiveSpeed, type Phase, type TimedChange,
} from '../live-shared.ts';
import { timedFromHalftime, type HalftimeChange, type HalftimeChanges, type TimedChange } from '../live-shared.ts';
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
  if (stopAtHalftime) return newMatch(home, away, seed, version).runToHalftime();
  return runMatch(home, away, seed, timedFromHalftime(changes), version);
}

function newMatch(home: TeamSheet, away: TeamSheet, seed: number, version?: string) {
  return new SpatialMatch(structuredClone(home), structuredClone(away), { seed, homeAdvantage: true, autoSubs: true, ...versionOpts(version) });
}

/**
 * Order of changes: first-half ones by time, then half-time, then second-half
 * ones by time. A change without a half (older data) is placed by its time.
 */
function changeOrder(c: TimedChange): [number, number] {
  if (c.at === 'ht') return [1, 0];
  const half = c.half ?? (c.at < 45 * 60 ? 1 : 2);
  return [half === 1 ? 0 : 2, c.at];
}

export interface RunHooks {
  /** Called once with the match stopped at the half-time whistle, before half-time changes go in. */
  onHalftime?: (m: SpatialMatch) => void;
  /** Filled with each change's outcome, by its index in the list given: null when it went in, else why not. */
  results?: (string | null)[];
  /** Stop at the first stoppage at or after this match time (and its changes up to then), instead of playing on. */
  stopAt?: number;
  /** Stop at the half-time whistle (pass first-half changes only). */
  untilHalftime?: boolean;
}

/**
 * Runs a match from its seed with managers' changes at any minute: the match
 * plays to each change, it goes in at the next stoppage, and the rest is
 * simulated from there. Everything before a change is the same as without it.
 * Changes that can't go in (say, no subs left) are skipped.
 */
export function runMatch(home: TeamSheet, away: TeamSheet, seed: number, changes: TimedChange[], version?: string, hooks: RunHooks = {}) {
  const m = newMatch(home, away, seed, version);
  const list = changes.map((c, i) => ({ c, i, k: changeOrder(c) })).sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.i - b.i);
  let htSeen = false;
  const halftime = () => {
    if (htSeen || !hooks.onHalftime) return;
    htSeen = true;
    m.runToHalftime();
    hooks.onHalftime(m);
  };
  for (const { c, i, k } of list) {
    if (hooks.stopAt != null && k[0] !== 1 && (c.at as number) > hooks.stopAt) break;
    if (k[0] >= 1) halftime();
    if (c.at === 'ht') m.runToHalftime();
    else { m.runUntilTime(c.at); m.runToDeadBall(); }
    if (m.isFinished) { if (hooks.results) hooks.results[i] = 'The match is over'; continue; }
    const problem = applyChange(m, c.side === 'home' ? 0 : 1, c.change);
    if (hooks.results) hooks.results[i] = problem;
  }
  if (hooks.stopAt != null) { m.runUntilTime(hooks.stopAt); m.runToDeadBall(); return m; }
  if (hooks.untilHalftime) return m.runToHalftime();
  halftime();
  return m.run();
}

/** The match stopped at the half-time whistle with the first-half changes in (half-time ones not yet). */
export function runToHalftime(home: TeamSheet, away: TeamSheet, seed: number, changes: TimedChange[], version?: string) {
  return runMatch(home, away, seed, changes.filter((c) => changeOrder(c)[0] === 0), version, { untilHalftime: true });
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

export { liveRatings } from '../engine/match-view.ts';
