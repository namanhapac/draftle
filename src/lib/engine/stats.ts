// Match stats, player ratings and consistency checks, all counted from the
// event ledger. Nothing here invents events.

import type { Match as ChainMatch } from './engine.ts';
import type { SpatialMatch } from './spatial.ts';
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

/** Player ratings out of 10, built from what each player actually did. */
export function playerLines(m: Match): PlayerLine[] {
  const out: PlayerLine[] = [];
  const goals = new Map<string, number>();
  const assists = new Map<string, number>();
  const xg = new Map<string, number>();
  const conceded = [0, 0];
  for (const e of m.events) {
    if (!e.shot) continue;
    const shooter = e.players[0];
    xg.set(shooter, (xg.get(shooter) ?? 0) + e.shot.xg);
    if (e.shot.outcome === 'goal') {
      goals.set(shooter, (goals.get(shooter) ?? 0) + 1);
      if (e.shot.assist) assists.set(e.shot.assist, (assists.get(e.shot.assist) ?? 0) + 1);
      conceded[e.team === 0 ? 1 : 0]++;
    }
  }
  const result = [Math.sign(m.score[0] - m.score[1]), Math.sign(m.score[1] - m.score[0])];
  const endMinute = 90;
  for (const st of m.states.values()) {
    const p = m.byId.get(st.id)!;
    const c = m.counters.get(st.id)!;
    const minutes = st.appeared ? (st.minutesOff ?? endMinute) - st.minutesOn : 0;
    const g = goals.get(st.id) ?? 0;
    const a = assists.get(st.id) ?? 0;
    let rating: number | null = null;
    if (st.appeared) {
      const isGk = p.roles[0] === 'GK';
      const isDef = ['CB', 'LB', 'RB'].includes(p.roles[0]);
      let r = 6.3;
      r += g * (isDef ? 1.2 : 1.0);
      r += a * 0.6;
      r += c.keyPasses * 0.12;
      r += (c.onTarget - g) * 0.08;
      r -= Math.max(0, c.shots - c.onTarget - 2) * 0.05;
      r += (c.tackles + c.interceptions) * (isDef ? 0.07 : 0.05);
      r -= c.fouls * 0.06;
      r += c.saves * 0.22;
      if (isGk || isDef) {
        const ga = conceded[st.team];
        r += ga === 0 ? 0.5 : -0.25 * ga;
      }
      r += result[st.team] * 0.25;
      // Booked or sent off.
      for (const e of m.events) {
        if (e.players[0] !== st.id) continue;
        if (e.kind === 'yellow') r -= 0.3;
        if (e.kind === 'red') r -= 1.2;
      }
      // Short cameos drift toward 6.5.
      const w = Math.min(1, minutes / 60);
      r = 6.5 + (r - 6.5) * Math.max(0.3, w);
      rating = Math.round(Math.max(3, Math.min(10, r)) * 10) / 10;
    }
    out.push({ id: st.id, name: p.name, team: st.team, minutes: Math.max(0, minutes), goals: g, assists: a, shots: c.shots, xg: Math.round((xg.get(st.id) ?? 0) * 100) / 100, rating });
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
