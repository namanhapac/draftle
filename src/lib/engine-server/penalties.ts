// Penalty shootout for knockout draws. Deterministic from the match seed, so a
// replay gives the same shootout. Takers are the starting XI, best finishers
// first (after the manager's own penalty taker); each kick's odds depend on the taker against the opposing keeper.
import { Rng } from '../engine/rng.ts';
import type { Player, TeamSheet } from '../engine/types.ts';

export interface Shootout {
  score: [number, number];
  kicks: { team: 0 | 1; taker: string; scored: boolean }[];
}

function takers(sheet: TeamSheet): Player[] {
  const byId = new Map(sheet.players.map((p) => [p.id, p]));
  const xi = sheet.startingXI.map((id) => byId.get(id)).filter((p): p is Player => !!p);
  const first = sheet.takers?.penalties;
  return [...xi].sort((a, b) => Number(b.id === first) - Number(a.id === first) || b.attrs.attacking + b.attrs.mental - (a.attrs.attacking + a.attrs.mental));
}

function keeper(sheet: TeamSheet): Player | undefined {
  const byId = new Map(sheet.players.map((p) => [p.id, p]));
  return sheet.startingXI.map((id) => byId.get(id)).find((p) => p?.roles[0] === 'GK');
}

export function shootout(home: TeamSheet, away: TeamSheet, seed: number): Shootout {
  const rng = new Rng((seed ^ 0x5bd1e995) >>> 0);
  const t = [takers(home), takers(away)];
  const gk = [keeper(home), keeper(away)];
  const score: [number, number] = [0, 0];
  const kicks: Shootout['kicks'] = [];
  const kick = (team: 0 | 1, i: number) => {
    const p = t[team][i % t[team].length];
    const k = gk[team === 0 ? 1 : 0];
    // ~75% on average; a top finisher against a weak keeper ~85%
    const odds = 0.75 + (p.attrs.attacking + p.attrs.mental - 28) * 0.008 - ((k?.attrs.goalkeeping ?? 10) - 14) * 0.012;
    const scored = rng.chance(Math.max(0.55, Math.min(0.9, odds)));
    if (scored) score[team]++;
    kicks.push({ team, taker: p.id, scored });
  };
  for (let i = 0; i < 5; i++) {
    kick(0, i);
    if (score[0] > score[1] + (5 - i)) break; // away can't catch up
    if (score[1] > score[0] + (4 - i)) break;
    kick(1, i);
    if (score[0] > score[1] + (4 - i) || score[1] > score[0] + (4 - i)) break;
  }
  for (let i = 5; score[0] === score[1] && i < 40; i++) {
    kick(0, i);
    kick(1, i);
  }
  if (score[0] === score[1]) score[rng.chance(0.5) ? 0 : 1]++; // never happens in practice
  return { score, kicks };
}
