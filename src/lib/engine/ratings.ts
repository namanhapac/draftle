// Player ratings out of 10, from the event ledger alone. The same sum runs at
// any moment of a match and at full time, so the rating on screen during play
// is the one the match ends on, and it moves when a player does something.
import type { MatchEvent, Player } from './types.ts';

/** What ratings need to know about a match (the engine's match and a stored replay both have it). */
export interface RatedMatch {
  events: MatchEvent[];
  byId: Map<string, Player>;
  teams: readonly { players: Player[]; startingXI: string[] }[];
}

/** Everyone starts here, and slides to BASE over his first hour: a quiet game is a 6.3. */
const START = 6.5;
const BASE = 6.3;

/** What each thing a player does is worth. */
const W = {
  goal: 1, defenderGoal: 1.2, penaltyGoal: 0.8, assist: 0.6, keyPass: 0.12,
  onTarget: 0.08, wayward: 0.05, bigMiss: 0.12,
  tackle: 0.05, defenderTackle: 0.07, beatMan: 0.05, lostBall: 0.03,
  foul: 0.06, penaltyGivenAway: 0.4, yellow: 0.3, red: 1.2,
  save: 0.16, saveXg: 0.4,
  conceded: 0.25, cleanSheet: 0.5, result: 0.25,
};

/** Seconds the event is settled at: a shot counts when it reaches the goal, not when it is hit. */
const settled = (e: MatchEvent) => e.tEnd ?? e.t ?? 0;

/** Every player's rating at match time t (seconds; leave out for full time). null: he hasn't played. */
export function ratingsAt(m: RatedMatch, t = Infinity): Map<string, number | null> {
  const seen = m.events.filter((e) => settled(e) <= t);
  const last = seen[seen.length - 1];
  const over = t === Infinity || last?.kind === 'fulltime';
  // events carry the match clock; between them it runs with the seconds (the second half starts at 45')
  const ht = seen.find((e) => e.kind === 'halftime');
  const now = over ? 90 : ht ? Math.min(90, 45 + Math.max(0, t - (ht.t ?? 0)) / 60) : Math.min(45, t / 60);

  const side = new Map<string, 0 | 1>();
  const from = new Map<string, number>(); // minute he came on
  const to = new Map<string, number>(); // minute he went off
  m.teams.forEach((s, i) => {
    for (const p of s.players) side.set(p.id, i as 0 | 1);
    for (const id of s.startingXI) from.set(id, 0);
  });
  const keeper = (id: string) => m.byId.get(id)?.roles[0] === 'GK';
  const defender = (id: string) => ['CB', 'LB', 'RB'].includes(m.byId.get(id)?.roles[0] ?? '');

  const sum = new Map<string, number>();
  const wide = new Map<string, number>(); // shots off target or blocked
  const add = (id: string | undefined, v: number) => { if (id) sum.set(id, (sum.get(id) ?? 0) + v); };
  const letIn = new Map<string, number>(); // goals conceded while he was on
  const score = [0, 0];

  for (const e of seen) {
    const [a, b] = e.players;
    const minute = Math.min(90, e.minute);
    if (e.shot) {
      const s = e.shot;
      const met = s.outcome === 'saved' || s.outcome === 'blocked';
      const stopper = met ? e.players[e.players.length - 1] : undefined;
      const creator = s.assist ?? (met ? (e.players.length > 2 ? b : undefined) : b);
      add(creator, W.keyPass);
      if (s.outcome === 'goal') {
        score[e.team]++;
        add(a, s.chance === 'penalty' ? W.penaltyGoal : defender(a) ? W.defenderGoal : W.goal);
        add(s.assist, W.assist);
        for (const [id, on] of from) {
          if (side.get(id) === e.team || on > minute || to.has(id)) continue;
          letIn.set(id, (letIn.get(id) ?? 0) + 1);
          if (keeper(id) || defender(id)) add(id, -W.conceded);
        }
      } else {
        if (s.outcome === 'saved') { add(a, W.onTarget); add(stopper, W.save + W.saveXg * s.xg); }
        else {
          if (s.outcome === 'blocked') add(stopper, defender(stopper!) ? W.defenderTackle : W.tackle);
          wide.set(a, (wide.get(a) ?? 0) + 1);
          if (wide.get(a)! > 2) add(a, -W.wayward);
        }
        if (s.xg >= 0.3) add(a, -W.bigMiss);
      }
    }
    switch (e.kind) {
      case 'tackle':
      case 'interception':
        add(a, defender(a) ? W.defenderTackle : W.tackle);
        add(b, -W.lostBall);
        break;
      case 'dribble': add(a, W.beatMan); add(b, -W.lostBall); break;
      case 'foul': add(a, -W.foul); break;
      case 'penalty': add(a, -W.penaltyGivenAway); break;
      case 'yellow': add(a, -W.yellow); break;
      case 'red': add(a, -W.red); to.set(a, minute); break;
      case 'injury': if (from.has(a)) to.set(a, minute); break;
      case 'sub':
        from.set(a, minute);
        if (e.subOut) to.set(e.subOut, minute);
        break;
    }
  }

  const out = new Map<string, number | null>();
  for (const id of m.byId.keys()) {
    const on = from.get(id);
    const team = side.get(id);
    if (on == null || team == null) { out.set(id, null); continue; }
    const minutes = Math.max(0, (to.get(id) ?? now) - on);
    const share = Math.min(1, minutes / 90);
    let r = START - (START - BASE) * Math.min(1, minutes / 60) + (sum.get(id) ?? 0);
    if ((keeper(id) || defender(id)) && !letIn.get(id)) r += W.cleanSheet * share;
    r += Math.sign(score[team] - score[team === 0 ? 1 : 0]) * W.result * share;
    out.set(id, Math.round(Math.max(3, Math.min(10, r)) * 10) / 10);
  }
  return out;
}
