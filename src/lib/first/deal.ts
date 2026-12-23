// The first draft: eleven rounds, one position each, three cards, take one. The
// rival takes one of the two left. Everything follows from the seed and your
// picks, so the browser and the server work out the same draft.
import { Rng } from '../engine/rng.ts';
import type { Role } from '../engine/types.ts';
import { POOL, type FirstCard } from './pool.ts';

export type { FirstCard };
export const FORMATION = '4-2-3-1';
export const BUDGET = 500;
/** The deal on the landing page: everyone's first cards, so the page can be static. */
export const OPENER = 0;

/** The first three cards anyone sees: the best known strikers in the game. */
const OPENING = [POOL.ST![0][0], POOL.ST![0][1], POOL.ST![1][0]];

export interface Round { role: Role; ask: string; /** Where he stands on the draft pitch, in %. */ x: number; y: number }
export const ROUNDS: Round[] = [
  { role: 'ST', ask: 'striker', x: 50, y: 12 },
  { role: 'LW', ask: 'left winger', x: 17, y: 20 },
  { role: 'RW', ask: 'right winger', x: 83, y: 20 },
  { role: 'AM', ask: 'playmaker', x: 50, y: 34 },
  { role: 'CM', ask: 'midfielder', x: 29, y: 49 },
  { role: 'DM', ask: 'holding midfielder', x: 71, y: 49 },
  { role: 'CB', ask: 'centre-back', x: 37, y: 75 },
  { role: 'CB', ask: 'centre-back', x: 63, y: 75 },
  { role: 'LB', ask: 'left-back', x: 13, y: 67 },
  { role: 'RB', ask: 'right-back', x: 87, y: 67 },
  { role: 'GK', ask: 'goalkeeper', x: 50, y: 91 },
];
/** The rounds in the engine's slot order for FORMATION (GK, LB, CB, CB, RB, DM, DM, LW, AM, RW, ST). */
export const SLOT_ROUNDS = [10, 8, 6, 7, 9, 4, 5, 1, 3, 2, 0];

export interface Taken { card: FirstCard; /** 0 to 2: which of the three. */ i: number }
export interface Draft {
  deals: FirstCard[][];
  mine: Taken[];
  his: Taken[];
  /** Money left, and the most the next pick may cost so the last rounds can still be paid. */
  left: number;
  most: number;
}

export function dealOf(seed: number): FirstCard[][] {
  const rng = new Rng(seed * 7919 + 11);
  const used = new Set<string>();
  const deals = ROUNDS.map(({ role }) => POOL[role]!.map((tier) => {
    const open = tier.filter((c) => !used.has(c.id));
    const card = seed === OPENER ? open[0] : rng.pick(open);
    used.add(card.id);
    return card;
  }));
  if (seed === OPENER) deals[0] = OPENING;
  return deals;
}

const cheapest = (deal: FirstCard[]) => Math.min(...deal.map((c) => c.price));
const spent = (t: Taken[]) => t.reduce((a, x) => a + x.card.price, 0);

/**
 * Plays the draft up to the picks made so far. Throws on a pick that isn't allowed.
 * In a dare the other side is a friend's finished draft from the same cards (`theirs`),
 * so both can have the same player.
 */
export function draftOf(seed: number, picks: number[], theirs?: number[]): Draft {
  const deals = dealOf(seed);
  const mine: Taken[] = [], his: Taken[] = [];
  const keep = (r: number) => deals.slice(r + 1).reduce((a, d) => a + cheapest(d), 0);
  picks.forEach((i, r) => {
    const deal = deals[r];
    if (!deal?.[i]) throw new Error('No such card');
    if (deal[i].price > BUDGET - spent(mine) - keep(r)) throw new Error('Too dear');
    if (theirs) {
      mine.push({ card: deal[i], i });
      his.push({ card: deal[theirs[r]], i: theirs[r] });
      return;
    }
    // he can pay for either: mostly a coin toss, leaning to the better card, so a first match is winnable
    const rng = new Rng(seed * 104729 + r * 31 + i + 1);
    const rest = [0, 1, 2].filter((k) => k !== i);
    // (left with two he can't pay for, he takes the cheaper one)
    let can = rest.filter((k) => deal[k].price <= BUDGET - spent(his) - keep(r));
    if (!can.length) can = [rest.reduce((a, b) => (deal[a].price <= deal[b].price ? a : b))];
    const j = can.length > 1 && rng.chance(0.2) ? can.reduce((a, b) => (deal[a].ovr >= deal[b].ovr ? a : b)) : rng.pick(can);
    mine.push({ card: deal[i], i });
    his.push({ card: deal[j], i: j });
  });
  const left = BUDGET - spent(mine);
  return { deals, mine, his, left, most: picks.length < ROUNDS.length ? left - keep(picks.length) : left };
}
