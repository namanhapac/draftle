// Match stats, player ratings and consistency checks, all counted from the
// event ledger. Nothing here invents events.

import type { Match as ChainMatch } from './engine.ts';
import type { SpatialMatch } from './spatial.ts';
import { ratingsAt } from './ratings.ts';
type Match = ChainMatch | SpatialMatch;

export interface TeamStats {
  goals: number;
  shots: number;
  onTarget: number;
  blocked: number;
  offTarget: number;
  xg: number;
  saves: number; // saves made BY this team's keeper
  corners: number;
  fouls: number;
  yellows: number;
  reds: number;
  offsides: number;
  possession: number; // % estimate from possession count
}

export interface PlayerLine {
  id: string;
  name: string;
  team: 0 | 1;
  minutes: number;
  goals: number;
  assists: number;
  shots: number;
  xg: number;
  rating: number | null; // null = unused
  energy?: number; // what he had left at the end, or when he came off (matches from 2026-12-24)
}

export function teamStats(m: Match): [TeamStats, TeamStats] {
  const blank = (): TeamStats => ({ goals: 0, shots: 0, onTarget: 0, blocked: 0, offTarget: 0, xg: 0, saves: 0, corners: 0, fouls: 0, yellows: 0, reds: 0, offsides: 0, possession: 50 });
  const s: [TeamStats, TeamStats] = [blank(), blank()];
  for (const e of m.events) {
    const t = s[e.team];
    const o = s[e.team === 0 ? 1 : 0];
    if (e.shot) {
      t.shots++;
      t.xg += e.shot.xg;
      if (e.shot.outcome === 'goal') t.goals++;
      if (e.shot.onTarget) t.onTarget++;
      if (e.shot.outcome === 'blocked') t.blocked++;
      if (e.shot.outcome === 'off_target') t.offTarget++;
      if (e.shot.outcome === 'saved') o.saves++;
    }
    if (e.kind === 'corner') t.corners++;
    if (e.kind === 'foul' || e.kind === 'penalty') t.fouls++;
    if (e.kind === 'yellow') t.yellows++;
    if (e.kind === 'red') t.reds++;
    if (e.kind === 'offside') t.offsides++;
  }
  // Possession estimate: share of possession-type events (passes completed are not tracked yet).
  const touches = [0, 0];
  for (const e of m.events) if (['shot', 'goal', 'corner', 'offside', 'possession'].includes(e.kind)) touches[e.team] += e.kind === 'possession' ? 3 : 1;
  for (const e of m.events) if (['tackle', 'interception'].includes(e.kind)) touches[e.team] += 1;
  const pt = (m as SpatialMatch).possessionTime;
  if (pt) {
    touches[0] = pt[0];
    touches[1] = pt[1];
  }
  const total = touches[0] + touches[1] || 1;
  s[0].possession = Math.round((100 * touches[0]) / total);
  s[1].possession = 100 - s[0].possession;
  for (const t of s) t.xg = Math.round(t.xg * 100) / 100;
  return s;
}

/** Every player's match in numbers, with his rating (see ratings.ts). */
export function playerLines(m: Match): PlayerLine[] {
  const out: PlayerLine[] = [];
  const goals = new Map<string, number>();
  const assists = new Map<string, number>();
  const xg = new Map<string, number>();
  for (const e of m.events) {
    if (!e.shot) continue;
    const shooter = e.players[0];
    xg.set(shooter, (xg.get(shooter) ?? 0) + e.shot.xg);
    if (e.shot.outcome === 'goal') {
      goals.set(shooter, (goals.get(shooter) ?? 0) + 1);
      if (e.shot.assist) assists.set(e.shot.assist, (assists.get(e.shot.assist) ?? 0) + 1);
    }
  }
  const ratings = ratingsAt(m);
  const endMinute = 90;
  for (const st of m.states.values()) {
    const p = m.byId.get(st.id)!;
    const c = m.counters.get(st.id)!;
    const minutes = st.appeared ? (st.minutesOff ?? endMinute) - st.minutesOn : 0;
    out.push({
      id: st.id, name: p.name, team: st.team, minutes: Math.max(0, minutes), goals: goals.get(st.id) ?? 0, assists: assists.get(st.id) ?? 0,
      shots: c.shots, xg: Math.round((xg.get(st.id) ?? 0) * 100) / 100, rating: st.appeared ? ratings.get(st.id) ?? null : null,
      energy: p.roles[0] === 'GK' ? 100 : Math.round(st.energy), // keepers are always ready for the next one
    });
  }
  return out;
}

/** Checks from the playtest's "statistical integrity" rules. Returns a list of problems (empty = OK). */
export function consistencyChecks(m: Match): string[] {
  const problems: string[] = [];
  const s = teamStats(m);
  for (const t of [0, 1] as const) {
    const o = t === 0 ? 1 : 0;
    if (s[t].goals !== m.score[t]) problems.push(`team ${t}: goals in stats (${s[t].goals}) != score (${m.score[t]})`);
    if (s[t].onTarget > s[t].shots) problems.push(`team ${t}: on target > shots`);
    if (s[t].goals > s[t].onTarget) problems.push(`team ${t}: goals > shots on target`);
    if (s[o].saves !== s[t].onTarget - s[t].goals) problems.push(`team ${t}: keeper saves don't match shots on target minus goals`);
  }
  for (const e of m.events) {
    for (const id of e.players) {
      const st = m.states.get(id);
      if (!st) problems.push(`${e.minute}': unknown player ${id}`);
      else if (!st.appeared) problems.push(`${e.minute}': ${id} appears but never played`);
    }
    if (e.kind === 'goal' || e.kind === 'shot' || e.kind === 'foul') {
      const st = m.states.get(e.players[0]);
      if (st && st.team !== e.team) problems.push(`${e.minute}': ${e.players[0]} credited to the wrong team`);
    }
  }
  for (const line of playerLines(m)) {
    const st = m.states.get(line.id)!;
    if (!st.appeared && line.rating !== null) problems.push(`${line.id} rated without playing`);
  }
  return problems;
}
