// Draft maths for the draft room: which places a squad still has open, what the
// money left buys, and a random pick that makes sense. The automatic picks in
// the database (_auto_choice) follow the same idea.
import { FORMATIONS } from './engine/formations.ts';

export interface DraftPlayer { id: string; roles: string[]; price_m: number; overall: number | null }

const LINE: Record<string, 'DEF' | 'MID' | 'ATT'> = { CB: 'DEF', LB: 'DEF', RB: 'DEF', DM: 'MID', CM: 'MID', AM: 'MID', LW: 'ATT', RW: 'ATT', ST: 'ATT' };

/** Places in the starting eleven nobody fills yet, and the players without one. `squad` is in pick order. */
export function openPlaces<T extends DraftPlayer>(formation: string, squad: T[]): { open: string[]; bench: T[] } {
  const open: string[] = (FORMATIONS[formation] ?? FORMATIONS['4-3-3']).map((s) => s.role);
  // In pick order, each takes his own position if it is open, else another he
  // can play, so a new pick never pushes anyone out.
  const bench = squad.filter((p) => {
    const role = p.roles.find((r) => open.includes(r));
    if (role) open.splice(open.indexOf(role), 1);
    return !role;
  });
  return { open, bench };
}

/** Money per starter still to sign, keeping £1M back for each bench place. Null once eleven are signed. */
export function perStarter(moneyLeft: number, owned: number, squadSize: number): { starters: number; each: number } | null {
  const starters = 11 - owned;
  if (starters <= 0) return null;
  const bench = Math.max(0, squadSize - Math.max(owned, 11));
  return { starters, each: Math.max(0, (moneyLeft - bench) / starters) };
}

export interface SpendWarning { left: number; starters: number; each: number; rating: number | null }

/**
 * Warns when a pick leaves too little for the rest of the eleven: less than 40%
 * of an even share of the budget for each starter. Only for a pick that costs
 * more than that share, so filling up cheaply never nags.
 */
export function spendWarning(price: number, moneyLeft: number, owned: number, squadSize: number, budget: number, available: DraftPlayer[]): SpendWarning | null {
  const now = perStarter(moneyLeft, owned, squadSize);
  const after = perStarter(moneyLeft - price, owned + 1, squadSize);
  if (!now || !after || price <= now.each) return null;
  const even = perStarter(budget, 0, squadSize)!.each;
  if (after.each >= even * 0.4) return null;
  return { left: moneyLeft - price, ...after, rating: usualRating(after.each, available) };
}

/** The middle rating of the players who cost about this much. */
export function usualRating(price: number, available: DraftPlayer[]): number | null {
  const p = Math.max(1, Math.round(price));
  const near = available.filter((f) => f.overall && Math.abs(f.price_m - p) <= Math.max(0, p * 0.2)).map((f) => f.overall!).sort((a, b) => a - b);
  return near.length ? near[Math.floor(near.length / 2)] : null;
}

/** Best-rated players a random pick draws from. */
const DRAW = 40;

/**
 * A random player worth having: a random place the squad still needs, then one
 * of the best-rated players for it who cost no more than a fair share (twice an
 * even split). `candidates` are players you can afford.
 */
export function randomPick<T extends DraftPlayer>(candidates: T[], squad: T[], formation: string, squadSize: number, moneyLeft: number): T | undefined {
  if (!candidates.length) return undefined;
  const { open, bench } = openPlaces(formation, squad);
  const slots = Math.max(1, squadSize - squad.length);
  const cap = Math.max(1, (moneyLeft * 2) / slots);
  const pick = <X,>(xs: X[]) => xs[Math.floor(Math.random() * xs.length)];

  const places: ((p: T) => boolean)[] = [];
  if (open.length) {
    const roles = [...new Set(open)].filter((r) => candidates.some((p) => p.roles.includes(r)));
    if (roles.length) { const role = pick(roles); places.push((p) => p.roles.includes(role)); }
  } else if (squadSize >= 16 && slots === 1 && squad.filter((p) => p.roles[0] === 'GK').length < 2) {
    places.push((p) => p.roles[0] === 'GK');
  } else {
    const cover = { DEF: 0, MID: 0, ATT: 0 };
    for (const p of bench) if (LINE[p.roles[0]]) cover[LINE[p.roles[0]]]++;
    const least = Math.min(...Object.values(cover));
    places.push((p) => !!LINE[p.roles[0]] && cover[LINE[p.roles[0]]] === least);
  }
  places.push(() => true);

  for (const fits of places) {
    const fit = candidates.filter(fits);
    if (!fit.length) continue;
    const fair = fit.filter((p) => p.price_m <= cap);
    const from = fair.length ? fair : fit;
    return pick([...from].sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0)).slice(0, DRAW));
  }
  return undefined;
}
