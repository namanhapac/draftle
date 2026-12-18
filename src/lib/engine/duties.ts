// Player roles ("duties"): how a player plays in his position, e.g. a striker
// can be a Poacher, a False nine or a Target man. Each role nudges where he
// stands and what he chooses to do on and off the ball. Every number is a
// multiplier where 1 = the standard role for that position, so a sheet with no
// roles plays exactly as before.

import type { Attributes, Role, Slot } from './types.ts';

export interface DutyMods {
  depth: number; // metres further forward (+) or back (-) when we have the ball
  defDepth: number; // same, when we don't
  width: number; // in possession: 1 = keep to the lane, < 1 = drift inside, > 1 = hug the line
  runs: number; // runs in behind
  overlap: number; // overlapping runs (full backs)
  box: number; // > 1 = first into the box for crosses
  shot: number; // willingness to shoot
  through: number; // through balls and long, risky forward passes
  cross: number; // crossing
  carry: number; // dribbling and carrying
  safe: number; // > 1 = prefers short, safe passes
  press: number; // closing down and tackling
  fatigue: number; // energy cost
  rush: number; // keepers: how far off the line to meet a runner
  keeperLine: number; // keepers: metres higher when we have the ball
}

export interface Duty {
  key: string;
  name: string;
  short: string;
  positions: Role[];
  /** Attributes that suit the role, for "best role" hints. */
  suits: (keyof Attributes)[];
  mods: Partial<DutyMods>;
}

export const NEUTRAL: DutyMods = {
  depth: 0, defDepth: 0, width: 1, runs: 1, overlap: 1, box: 1, shot: 1, through: 1, cross: 1, carry: 1, safe: 1, press: 1, fatigue: 1, rush: 1, keeperLine: 0,
};

const D = (key: string, name: string, short: string, positions: Role[], suits: (keyof Attributes)[], mods: Partial<DutyMods> = {}): Duty => ({ key, name, short, positions, suits, mods });

// The first role listed for a position is its standard (neutral) role.
export const DUTIES: Duty[] = [
  // Goalkeepers
  D('gk', 'Goalkeeper', 'GK', ['GK'], ['goalkeeping']),
  D('sk', 'Sweeper keeper', 'SK', ['GK'], ['goalkeeping', 'physical'], { rush: 1.45, keeperLine: 5, safe: 1.15, through: 1.1 }),
  D('ssk', 'Shot stopper', 'SS', ['GK'], ['goalkeeping', 'mental'], { rush: 0.7, keeperLine: -2, safe: 0.9 }),
  // Centre backs
  D('cd', 'Central defender', 'CD', ['CB'], ['defending', 'physical']),
  D('bpd', 'Ball-playing defender', 'BPD', ['CB'], ['defending', 'creativity'], { through: 1.35, carry: 1.2, safe: 0.9 }),
  D('stp', 'Stopper', 'STP', ['CB'], ['defending', 'physical'], { press: 1.4, defDepth: 3, fatigue: 1.06 }),
  D('ncb', 'No-nonsense defender', 'NCB', ['CB'], ['defending', 'physical'], { through: 0.75, carry: 0.7, safe: 1.15, defDepth: -2 }),
  // Full backs and wing backs
  D('fb', 'Full back', 'FB', ['LB', 'RB'], ['defending', 'physical']),
  D('wb', 'Wing back', 'WB', ['LB', 'RB'], ['physical', 'creativity'], { depth: 8, overlap: 1.6, cross: 1.25, width: 1.05, fatigue: 1.1, defDepth: 2 }),
  D('ifb', 'Inverted full back', 'IFB', ['LB', 'RB'], ['creativity', 'mental'], { depth: 5, width: 0.45, overlap: 0.15, cross: 0.6, safe: 1.15 }),
  D('dfb', 'Defensive full back', 'DFB', ['LB', 'RB'], ['defending', 'mental'], { depth: -5, overlap: 0.3, cross: 0.8, defDepth: -2, fatigue: 0.95 }),
  // Defensive midfield
  D('dm', 'Defensive midfielder', 'DM', ['DM'], ['defending', 'creativity']),
  D('anc', 'Anchor', 'A', ['DM'], ['defending', 'mental'], { depth: -4, runs: 0.3, safe: 1.2, defDepth: -2, carry: 0.8 }),
  D('dlp', 'Deep-lying playmaker', 'DLP', ['DM', 'CM'], ['creativity', 'mental'], { depth: -2, through: 1.45, safe: 0.9, runs: 0.5 }),
  D('bwm', 'Ball-winning midfielder', 'BWM', ['DM', 'CM'], ['defending', 'physical'], { press: 1.6, defDepth: 3, through: 0.8, fatigue: 1.1 }),
  D('reg', 'Regista', 'REG', ['DM'], ['creativity'], { through: 1.6, carry: 1.15, safe: 0.8, depth: 3, press: 0.85 }),
  // Central midfield
  D('cm', 'Central midfielder', 'CM', ['CM'], ['creativity', 'mental']),
  D('b2b', 'Box-to-box', 'B2B', ['CM'], ['physical', 'attacking'], { runs: 2.2, shot: 1.25, box: 1.3, press: 1.15, fatigue: 1.12, depth: 3 }),
  D('mez', 'Mezzala', 'MEZ', ['CM'], ['creativity', 'attacking'], { depth: 5, width: 1.45, runs: 1.8, carry: 1.3, shot: 1.15, defDepth: 0 }),
  D('car', 'Carrilero', 'CAR', ['CM'], ['physical', 'mental'], { width: 1.3, safe: 1.15, press: 1.15, runs: 0.6 }),
  // Attacking midfield
  D('am', 'Attacking midfielder', 'AM', ['AM'], ['creativity', 'attacking']),
  D('ap', 'Advanced playmaker', 'AP', ['AM', 'LW', 'RW'], ['creativity', 'mental'], { through: 1.5, shot: 0.85, runs: 0.6, depth: -2, width: 0.8 }),
  D('ssh', 'Shadow striker', 'SS', ['AM'], ['attacking', 'physical'], { runs: 2, shot: 1.35, box: 1.4, depth: 5, through: 0.85, press: 0.9 }),
  D('eng', 'Enganche', 'ENG', ['AM'], ['creativity'], { through: 1.7, runs: 0.25, press: 0.6, carry: 0.9, fatigue: 0.9 }),
  // Wide players
  D('w', 'Winger', 'W', ['LW', 'RW'], ['physical', 'creativity']),
  D('if', 'Inside forward', 'IF', ['LW', 'RW'], ['attacking', 'physical'], { width: 0.7, shot: 1.35, carry: 1.2, runs: 1.3, cross: 0.6, box: 1.2 }),
  D('wm', 'Wide midfielder', 'WM', ['LW', 'RW'], ['physical', 'mental'], { depth: -4, defDepth: -3, press: 1.2, runs: 0.7, safe: 1.1 }),
  D('wtf', 'Wide target forward', 'WTF', ['LW', 'RW'], ['physical', 'attacking'], { width: 0.85, box: 1.6, carry: 0.8, shot: 1.15 }),
  // Strikers
  D('af', 'Advanced forward', 'AF', ['ST'], ['attacking', 'physical']),
  D('p', 'Poacher', 'P', ['ST'], ['attacking'], { shot: 1.4, runs: 1.35, box: 1.5, carry: 0.75, through: 0.75, press: 0.75, depth: 1, fatigue: 0.92 }),
  D('tm', 'Target man', 'TM', ['ST'], ['physical', 'attacking'], { box: 1.8, runs: 0.55, carry: 0.6, safe: 1.2, shot: 1.1 }),
  D('ss2', 'Second striker', '2S', ['ST'], ['creativity', 'attacking'], { depth: -6, through: 1.3, shot: 1.1, runs: 0.9, carry: 1.15, box: 0.8 }),
  D('f9', 'False nine', 'F9', ['ST'], ['creativity', 'mental'], { depth: -10, through: 1.6, runs: 0.3, carry: 1.25, shot: 0.85, box: 0.6 }),
  D('pf', 'Pressing forward', 'PF', ['ST'], ['physical', 'defending'], { press: 1.8, defDepth: 4, fatigue: 1.12, shot: 0.95 }),
];

export const DUTY_BY_KEY = new Map(DUTIES.map((d) => [d.key, d]));

/** The roles a player in this slot can be given (first = standard). */
export function dutiesFor(slot: Slot): Duty[] {
  const list = DUTIES.filter((d) => d.positions.includes(slot.role));
  const std = list.find((d) => Object.keys(d.mods).length === 0) ?? list[0];
  return [std, ...list.filter((d) => d !== std)];
}

/** The standard role for a slot. */
export function defaultDuty(slot: Slot): string {
  return dutiesFor(slot)[0].key;
}

/** A role key if it fits the slot, otherwise the slot's standard role. */
export function validDuty(slot: Slot, key: string | undefined | null): string {
  const d = key ? DUTY_BY_KEY.get(key) : undefined;
  return d && d.positions.includes(slot.role) ? d.key : defaultDuty(slot);
}

/** Full set of modifiers for a role (unknown = neutral). */
const MODS_CACHE = new Map<string, DutyMods>();
export function dutyMods(key: string | undefined | null): DutyMods {
  if (!key) return NEUTRAL;
  let m = MODS_CACHE.get(key);
  if (!m) {
    const d = DUTY_BY_KEY.get(key);
    m = d ? { ...NEUTRAL, ...d.mods } : NEUTRAL;
    MODS_CACHE.set(key, m);
  }
  return m;
}

/** Push a utility score up (k > 1) or down (k < 1), whatever its sign. */
export function lean(U: number, k: number): number {
  if (k === 1) return U;
  return U > 0 ? U * k : U / k;
}

/** How well a player's attributes suit a role, 0..20. */
export function dutySuit(attrs: Attributes, key: string): number {
  const d = DUTY_BY_KEY.get(key);
  if (!d) return 0;
  return d.suits.reduce((s, a) => s + attrs[a], 0) / d.suits.length;
}
