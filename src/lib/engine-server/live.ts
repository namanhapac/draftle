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
import { cleanTakers, TACTIC_OPTIONS } from './sheet.ts';
import { matchKey, recall, remember, stableJson } from './match-cache.ts';
import { versionOpts } from './run.ts';

export {
  HALFTIME_LIMIT, KICKOFF_COUNTDOWN, LIVE_COLUMNS, RESUME_COUNTDOWN,
  timedFromHalftime, type HalftimeChange, type HalftimeChanges, type LiveRow, type LiveSpeed, type Phase, type TimedChange,
} from '../live-shared.ts';
import { timedFromHalftime, type HalftimeChange, type HalftimeChanges, type TimedChange } from '../live-shared.ts';
const MENTALITIES: Mentality[] = ['defensive', 'balanced', 'attacking'];

/** The team on the pitch now, in formation slot order (empty slots dropped, e.g. after a red card; a hurt player who can still be replaced keeps his). */
export function currentXI(m: SpatialMatch, team: 0 | 1): string[] {
  const slots = FORMATIONS[m.formationOf(team)];
  const on = [...m.onPitch(team).map((o) => ({ id: o.player.id, slot: o.slot })), ...m.hurtOf(team)];
  return on
    .map((o) => ({ id: o.id, i: slots.indexOf(o.slot) }))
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
  if (ch.forHurt) return m.hurtOf(team).some((h) => h.id === ch.forHurt!.out) && m.substitute(team, ch.forHurt.out, ch.forHurt.in) ? null : 'He cannot come on';
  if (ch.talk && !m.teamTalk(team, ch.talk)) return 'Unknown team talk';
  if (ch.assistant) m.setAssistant(team, true);
  if (!ch.xi) return null;
  if (!ch.assistant) m.setAssistant(team, false);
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
  // last, so a sub who has just come on can take them
  if (ch.takers) m.setTakers(team, cleanTakers(ch.takers, (id) => m.states.get(id)?.team === team));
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
  /** Carry on from the last moment this server remembers of the match, and remember more (live matches; the result is the same). */
  cache?: boolean;
}

/** How often (match seconds) a live match is remembered along the way. */
const REMEMBER_EVERY = 300;

/**
 * Runs a match from its seed with managers' changes at any minute: the match
 * plays to each change, it goes in at the next stoppage (a sub for a hurt
 * player at once), and the rest is
 * simulated from there. Everything before a change is the same as without it.
 * Changes that can't go in (say, no subs left) are skipped.
 */
export function runMatch(home: TeamSheet, away: TeamSheet, seed: number, changes: TimedChange[], version?: string, hooks: RunHooks = {}) {
  const list = changes.map((c, i) => ({ c, i, k: changeOrder(c) })).sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.i - b.i);
  const sig = (n: number) => stableJson(list.slice(0, n).map((x) => x.c));
  const outcomes: (string | null)[] = [];
  const key = hooks.cache ? matchKey(home, away, seed, version) : '';
  // From a remembered moment: the same changes in so far, and not past anything still to be done.
  const from = !hooks.cache ? null : recall(key, (s) => {
    const n = s.results.length;
    if (n > list.length || s.sig !== sig(n)) return false;
    const beforeHalf = s.at !== 'second';
    if ((hooks.onHalftime || hooks.untilHalftime) && !beforeHalf) return false;
    const next = list[n]?.c;
    if (hooks.stopAt != null && s.t > hooks.stopAt) return false;
    if (!next) return true;
    if (next.at === 'ht') return beforeHalf;
    return s.t <= next.at && !(s.at === 'whistle' && list[n].k[0] === 0);
  });
  const m = from?.m ?? newMatch(home, away, seed, version);
  if (from) outcomes.push(...from.results);
  if (hooks.results) outcomes.forEach((r, n) => { hooks.results![list[n].i] = r; });
  let whistleT = from?.at === 'whistle' ? from.t : -1;
  const keep = () => {
    if (hooks.cache) remember(key, m, !m.pastHalftime ? 'first' : m.t === whistleT ? 'whistle' : 'second', sig(outcomes.length), outcomes);
  };
  // Playing on, with a copy kept every few minutes and at the whistle.
  const playTo = (sec: number) => {
    if (!hooks.cache) { m.runUntilTime(sec); return; }
    while (!m.isFinished && m.t < sec) {
      m.runUntilTime(Math.min(sec, (Math.floor(m.t / REMEMBER_EVERY) + 1) * REMEMBER_EVERY));
      keep();
    }
  };
  const toWhistle = () => {
    if (m.pastHalftime) return;
    if (hooks.cache) {
      // stop short of the earliest possible whistle, then go to it exactly
      for (let t = (Math.floor(m.t / REMEMBER_EVERY) + 1) * REMEMBER_EVERY; t <= 45 * 60; t += REMEMBER_EVERY) if (!m.pastHalftime) { m.runUntilTime(t); keep(); }
    }
    m.runToHalftime();
    whistleT = m.t;
    keep();
  };
  let htSeen = false;
  const halftime = () => {
    if (htSeen || !hooks.onHalftime) return;
    htSeen = true;
    toWhistle();
    hooks.onHalftime(m);
  };
  for (const [n, { c, i, k }] of list.entries()) {
    if (n < outcomes.length) continue;
    if (hooks.stopAt != null && k[0] !== 1 && (c.at as number) > hooks.stopAt) break;
    if (k[0] >= 1) halftime();
    if (c.at === 'ht') toWhistle();
    else { playTo(c.at); if (!c.change.forHurt) m.runToDeadBall(); }
    if (m.isFinished) { if (hooks.results) hooks.results[i] = 'The match is over'; outcomes.push('The match is over'); continue; }
    const problem = applyChange(m, c.side === 'home' ? 0 : 1, c.change);
    outcomes.push(problem);
    if (hooks.results) hooks.results[i] = problem;
  }
  if (hooks.stopAt != null) { playTo(hooks.stopAt); m.runToDeadBall(); return m; }
  halftime();
  if (hooks.untilHalftime) { toWhistle(); return m; }
  if (hooks.cache) playTo(Infinity);
  return m.run();
}

/** The match stopped at the half-time whistle with the first-half changes in (half-time ones not yet). */
export function runToHalftime(home: TeamSheet, away: TeamSheet, seed: number, changes: TimedChange[], version?: string, cache = false) {
  return runMatch(home, away, seed, changes.filter((c) => changeOrder(c)[0] === 0), version, { untilHalftime: true, cache });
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
