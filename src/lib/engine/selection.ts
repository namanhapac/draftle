// Picking players for slots: how well a player suits a position, from the
// attributes that position actually uses, times how familiar he is with it.
// Used for the auto XI (bots, clubs with no saved lineup) and auto subs.

import { attrOf, type AnyAttr } from './attributes.ts';
import { FORMATIONS, roleFit } from './formations.ts';
import { legsWorth } from './season.ts';
import type { Player, Role } from './types.ts';

export const POSITION_WEIGHTS: Record<Role, Partial<Record<AnyAttr, number>>> = {
  GK: { goalkeeping: 5, decisions: 1, composure: 1 },
  CB: { marking: 3, tackling: 3, heading: 2, strength: 2, anticipation: 2, pace: 1, composure: 1, passing: 1 },
  LB: { tackling: 2, marking: 2, pace: 2, stamina: 2, acceleration: 1, crossing: 1, anticipation: 1 },
  RB: { tackling: 2, marking: 2, pace: 2, stamina: 2, acceleration: 1, crossing: 1, anticipation: 1 },
  DM: { tackling: 2, anticipation: 2, passing: 2, decisions: 2, marking: 1.5, stamina: 1, strength: 1 },
  CM: { passing: 3, vision: 2, decisions: 2, stamina: 1.5, firstTouch: 1.5, tackling: 1, dribbling: 1 },
  AM: { vision: 3, passing: 2, dribbling: 2, firstTouch: 2, offTheBall: 1.5, longShots: 1, finishing: 1 },
  LW: { dribbling: 3, pace: 2, acceleration: 2, crossing: 1.5, finishing: 1.5, offTheBall: 1, firstTouch: 1 },
  RW: { dribbling: 3, pace: 2, acceleration: 2, crossing: 1.5, finishing: 1.5, offTheBall: 1, firstTouch: 1 },
  ST: { finishing: 4, offTheBall: 3, composure: 2, heading: 1.5, pace: 1.5, strength: 1, firstTouch: 1 },
};

/** How good a player would be in a position (about 1..20). */
export function slotScore(p: Player, role: Role): number {
  const w = POSITION_WEIGHTS[role];
  let s = 0;
  let n = 0;
  for (const [k, wt] of Object.entries(w) as [AnyAttr, number][]) {
    s += attrOf(p.attrs, k) * wt;
    n += wt;
  }
  return (s / n) * roleFit(p.roles, role) ** 1.5;
}

/**
 * Best XI for a formation. Start greedy (best player-slot pair first), then
 * keep swapping any two picks, or a pick with a bench player, while that
 * raises the total.
 */
export function bestXI(players: Player[], formation: string, condition?: Record<string, number>): string[] {
  const slots = FORMATIONS[formation] ?? FORMATIONS['4-3-3'];
  const score = new Map<string, number[]>(players.map((p) => [p.id, slots.map((s) => slotScore(p, s.role) * legsWorth(condition?.[p.id] ?? 100))]));
  const xi: (string | undefined)[] = new Array(slots.length);
  const used = new Set<string>();
  const pairs = players.flatMap((p) => slots.map((_, i) => ({ id: p.id, i, v: score.get(p.id)![i] }))).sort((a, b) => b.v - a.v);
  for (const { id, i } of pairs) {
    if (xi[i] !== undefined || used.has(id)) continue;
    xi[i] = id;
    used.add(id);
  }
  const val = (id: string | undefined, i: number) => (id ? score.get(id)![i] : 0);
  for (let pass = 0; pass < 20; pass++) {
    let improved = false;
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        if (val(xi[i], j) + val(xi[j], i) > val(xi[i], i) + val(xi[j], j) + 1e-9) {
          [xi[i], xi[j]] = [xi[j], xi[i]];
          improved = true;
        }
      }
      for (const p of players) {
        if (used.has(p.id)) continue;
        if (score.get(p.id)![i] > val(xi[i], i) + 1e-9) {
          if (xi[i]) used.delete(xi[i]!);
          xi[i] = p.id;
          used.add(p.id);
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return xi.filter((x): x is string => !!x);
}
