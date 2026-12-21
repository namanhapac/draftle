import type { Slot } from './types.ts';

// Slot order = order of startingXI in a TeamSheet.
const S = (role: Slot['role'], line: Slot['line'], lane: Slot['lane'], depth?: number): Slot => (depth === undefined ? { role, line, lane } : { role, line, lane, depth });
const BACK4 = () => [S('GK', 'GK', 'C'), S('LB', 'DEF', 'L'), S('CB', 'DEF', 'C'), S('CB', 'DEF', 'C'), S('RB', 'DEF', 'R')];
const BACK3 = () => [S('GK', 'GK', 'C'), S('CB', 'DEF', 'L'), S('CB', 'DEF', 'C'), S('CB', 'DEF', 'R')];
const BACK5 = () => [S('GK', 'GK', 'C'), S('LB', 'DEF', 'L', 12), S('CB', 'DEF', 'L'), S('CB', 'DEF', 'C'), S('CB', 'DEF', 'R'), S('RB', 'DEF', 'R', 12)];

// Slot order = order of startingXI in a TeamSheet. `depth` (metres ahead of the
// back line) overrides the default for the role, so e.g. the wide players of a
// 4-2-3-1 sit level with the No. 10 instead of up with the striker.
export const FORMATIONS: Record<string, Slot[]> = {
  '4-3-3': [...BACK4(), S('DM', 'MID', 'C'), S('CM', 'MID', 'L'), S('CM', 'MID', 'R'), S('LW', 'ATT', 'L'), S('ST', 'ATT', 'C'), S('RW', 'ATT', 'R')],
  '4-2-3-1': [...BACK4(), S('DM', 'MID', 'C', 13), S('DM', 'MID', 'C', 13), S('LW', 'ATT', 'L', 31), S('AM', 'ATT', 'C', 31), S('RW', 'ATT', 'R', 31), S('ST', 'ATT', 'C')],
  '4-4-2': [...BACK4(), S('LW', 'MID', 'L'), S('CM', 'MID', 'C'), S('CM', 'MID', 'C'), S('RW', 'MID', 'R'), S('ST', 'ATT', 'C'), S('ST', 'ATT', 'C')],
  '4-4-2 ◇': [...BACK4(), S('DM', 'MID', 'C'), S('CM', 'MID', 'L'), S('CM', 'MID', 'R'), S('AM', 'MID', 'C'), S('ST', 'ATT', 'C'), S('ST', 'ATT', 'C')],
  '4-1-4-1': [...BACK4(), S('DM', 'MID', 'C'), S('LW', 'MID', 'L', 26), S('CM', 'MID', 'C', 24), S('CM', 'MID', 'C', 24), S('RW', 'MID', 'R', 26), S('ST', 'ATT', 'C')],
  '4-4-1-1': [...BACK4(), S('LW', 'MID', 'L'), S('CM', 'MID', 'C'), S('CM', 'MID', 'C'), S('RW', 'MID', 'R'), S('AM', 'ATT', 'C', 34), S('ST', 'ATT', 'C')],
  '4-3-1-2': [...BACK4(), S('CM', 'MID', 'L', 19), S('DM', 'MID', 'C', 15), S('CM', 'MID', 'R', 19), S('AM', 'MID', 'C'), S('ST', 'ATT', 'C'), S('ST', 'ATT', 'C')],
  '4-3-2-1': [...BACK4(), S('CM', 'MID', 'L', 19), S('DM', 'MID', 'C', 15), S('CM', 'MID', 'R', 19), S('AM', 'ATT', 'L', 32), S('AM', 'ATT', 'R', 32), S('ST', 'ATT', 'C')],
  '3-5-2': [...BACK3(), S('LB', 'MID', 'L'), S('DM', 'MID', 'C'), S('CM', 'MID', 'C'), S('RB', 'MID', 'R'), S('AM', 'MID', 'C'), S('ST', 'ATT', 'C'), S('ST', 'ATT', 'C')],
  '3-4-3': [...BACK3(), S('LB', 'MID', 'L'), S('CM', 'MID', 'C', 18), S('CM', 'MID', 'C', 18), S('RB', 'MID', 'R'), S('LW', 'ATT', 'L'), S('ST', 'ATT', 'C'), S('RW', 'ATT', 'R')],
  '3-4-2-1': [...BACK3(), S('LB', 'MID', 'L'), S('CM', 'MID', 'C', 18), S('CM', 'MID', 'C', 18), S('RB', 'MID', 'R'), S('AM', 'ATT', 'L', 32), S('AM', 'ATT', 'R', 32), S('ST', 'ATT', 'C')],
  '3-4-1-2': [...BACK3(), S('LB', 'MID', 'L'), S('CM', 'MID', 'C', 18), S('CM', 'MID', 'C', 18), S('RB', 'MID', 'R'), S('AM', 'MID', 'C', 30), S('ST', 'ATT', 'C'), S('ST', 'ATT', 'C')],
  '5-3-2': [...BACK5(), S('CM', 'MID', 'L', 20), S('DM', 'MID', 'C', 14), S('CM', 'MID', 'R', 20), S('ST', 'ATT', 'C'), S('ST', 'ATT', 'C')],
  '5-4-1': [...BACK5(), S('LW', 'MID', 'L', 23), S('CM', 'MID', 'C', 19), S('CM', 'MID', 'C', 19), S('RW', 'MID', 'R', 23), S('ST', 'ATT', 'C')],
};

/** Short position label for a slot, e.g. LWB for a left back pushed into midfield. */
export function slotLabel(s: Slot): string {
  const side = s.lane === 'L' ? 'L' : s.lane === 'R' ? 'R' : '';
  switch (s.role) {
    case 'LB':
    case 'RB':
      return s.line === 'MID' || (s.depth ?? 0) >= 10 ? s.role[0] + 'WB' : s.role;
    case 'LW':
    case 'RW':
      if (s.line === 'MID') return s.role[0] + 'M';
      return (s.depth ?? 37) <= 33 ? s.role[0] + 'AM' : s.role;
    case 'AM':
      return side ? side + 'AM' : 'AM';
    default:
      return s.role;
  }
}

/** How well a player fits a role he is placed in. */
const RELATED: Record<string, string[]> = {
  GK: [],
  LB: ['RB', 'CB', 'LW'],
  RB: ['LB', 'CB', 'RW'],
  CB: ['DM', 'LB', 'RB'],
  DM: ['CM', 'CB'],
  CM: ['DM', 'AM'],
  AM: ['CM', 'ST', 'LW', 'RW'],
  LW: ['RW', 'AM', 'LB'],
  RW: ['LW', 'AM', 'RB'],
  ST: ['AM', 'LW', 'RW'],
};

/**
 * Position familiarity, 0..1. Natural position 1, a listed second position
 * 0.95, a neighbouring one 0.85, anything else 0.7. In the match engine this
 * mostly hits reading the game (positioning, decisions), not pace.
 */
export function roleFit(playerRoles: string[], role: string): number {
  if (playerRoles[0] === role) return 1;
  if (playerRoles.includes(role)) return 0.95;
  if (role === 'GK' || playerRoles[0] === 'GK') return 0.35;
  if (playerRoles.some((r) => RELATED[r]?.includes(role))) return 0.85;
  return 0.7;
}

/**
 * A player's rating as he plays in a slot. Out of position he reads the game
 * worse (see eff() in spatial.ts: about half the familiarity loss reaches his
 * play), so the number shown drops the same way.
 */
export function slotRating(overall: number, playerRoles: string[], role: string): number {
  return Math.round(overall * (1 - (1 - roleFit(playerRoles, role)) * 0.5));
}

/** XI rating: the average slot rating of the eleven, in formation order. */
export function xiRating(formation: string, xi: string[], get: (id: string) => { overall: number | null; roles: string[] } | undefined): number {
  const slots = FORMATIONS[formation];
  if (!slots || !xi.length) return 0;
  const sum = xi.reduce((s, id, i) => {
    const p = get(id);
    return s + (p && slots[i] ? slotRating(p.overall ?? 0, p.roles, slots[i].role) : p?.overall ?? 0);
  }, 0);
  return Math.round(sum / xi.length);
}

const LINE_ORDER = { GK: 0, DEF: 1, MID: 2, ATT: 3 } as const;
const LANE_ORDER = { L: 0, C: 1, R: 2 } as const;

/** Two slots "interact" if they are on the same or neighbouring lines and lanes. */
export function slotsInteract(a: Slot, b: Slot): boolean {
  return Math.abs(LINE_ORDER[a.line] - LINE_ORDER[b.line]) <= 1 && Math.abs(LANE_ORDER[a.lane] - LANE_ORDER[b.lane]) <= 1;
}

/** Rough pitch coordinates (0..100) for a slot, from the attacking team's point of view. */
export function slotXY(s: Slot): { x: number; y: number } {
  const x = { GK: 5, DEF: 25, MID: 50, ATT: 75 }[s.line];
  const y = { L: 20, C: 50, R: 80 }[s.lane];
  return { x, y };
}

const SLOT_Y_CACHE = new Map<string, number[]>();
/** Each slot's base position across a 68 m wide pitch (0 = left touchline). */
export function slotBaseY(formation: string): number[] {
  const c = SLOT_Y_CACHE.get(formation);
  if (c) return c;
  const slots = FORMATIONS[formation];
  const comp: Record<string, number> = { GK: 0, CB: 0.45, DM: 0.4, CM: 0.55, AM: 0.4, ST: 0.35, LB: 1, RB: 1, LW: 1, RW: 1 };
  const out = slots.map((s, i) => {
    const laneY = { L: 8, C: 34, R: 60 }[s.lane];
    let y = 34 + (laneY - 34) * comp[s.role];
    const same = slots.map((_, j) => j).filter((j) => slots[j].role === s.role && slots[j].lane === s.lane);
    if (same.length > 1) y += (same.indexOf(i) - (same.length - 1) / 2) * 15;
    return y;
  });
  SLOT_Y_CACHE.set(formation, out);
  return out;
}

/** How far (metres) ahead of the defensive line a slot plays. */
export function roleOffset(s: Slot): number {
  if (s.depth !== undefined) return s.depth;
  switch (s.role) {
    case 'GK':
    case 'CB':
      return 0;
    case 'LB':
    case 'RB':
      return s.line === 'MID' ? 20 : 7;
    case 'DM':
      return 11;
    case 'CM':
      return 21;
    case 'AM':
      return 31;
    case 'LW':
    case 'RW':
      return s.line === 'MID' ? 25 : 37;
    default:
      return 41;
  }
}
