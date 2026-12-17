import type { Slot } from './types.ts';

// Slot order = order of startingXI in a TeamSheet.
export const FORMATIONS: Record<string, Slot[]> = {
  '4-3-3': [
    { role: 'GK', line: 'GK', lane: 'C' },
    { role: 'LB', line: 'DEF', lane: 'L' },
    { role: 'CB', line: 'DEF', lane: 'C' },
    { role: 'CB', line: 'DEF', lane: 'C' },
    { role: 'RB', line: 'DEF', lane: 'R' },
    { role: 'DM', line: 'MID', lane: 'C' },
    { role: 'CM', line: 'MID', lane: 'L' },
    { role: 'CM', line: 'MID', lane: 'R' },
    { role: 'LW', line: 'ATT', lane: 'L' },
    { role: 'ST', line: 'ATT', lane: 'C' },
    { role: 'RW', line: 'ATT', lane: 'R' },
  ],
  '4-2-3-1': [
    { role: 'GK', line: 'GK', lane: 'C' },
    { role: 'LB', line: 'DEF', lane: 'L' },
    { role: 'CB', line: 'DEF', lane: 'C' },
    { role: 'CB', line: 'DEF', lane: 'C' },
    { role: 'RB', line: 'DEF', lane: 'R' },
    { role: 'DM', line: 'MID', lane: 'L' },
    { role: 'CM', line: 'MID', lane: 'R' },
    { role: 'AM', line: 'ATT', lane: 'C' },
    { role: 'LW', line: 'ATT', lane: 'L' },
    { role: 'RW', line: 'ATT', lane: 'R' },
    { role: 'ST', line: 'ATT', lane: 'C' },
  ],
  '4-4-2': [
    { role: 'GK', line: 'GK', lane: 'C' },
    { role: 'LB', line: 'DEF', lane: 'L' },
    { role: 'CB', line: 'DEF', lane: 'C' },
    { role: 'CB', line: 'DEF', lane: 'C' },
    { role: 'RB', line: 'DEF', lane: 'R' },
    { role: 'LW', line: 'MID', lane: 'L' },
    { role: 'CM', line: 'MID', lane: 'C' },
    { role: 'CM', line: 'MID', lane: 'C' },
    { role: 'RW', line: 'MID', lane: 'R' },
    { role: 'ST', line: 'ATT', lane: 'C' },
    { role: 'ST', line: 'ATT', lane: 'C' },
  ],
  '3-5-2': [
    { role: 'GK', line: 'GK', lane: 'C' },
    { role: 'CB', line: 'DEF', lane: 'L' },
    { role: 'CB', line: 'DEF', lane: 'C' },
    { role: 'CB', line: 'DEF', lane: 'R' },
    { role: 'LB', line: 'MID', lane: 'L' },
    { role: 'DM', line: 'MID', lane: 'C' },
    { role: 'CM', line: 'MID', lane: 'C' },
    { role: 'RB', line: 'MID', lane: 'R' },
    { role: 'AM', line: 'MID', lane: 'C' },
    { role: 'ST', line: 'ATT', lane: 'C' },
    { role: 'ST', line: 'ATT', lane: 'C' },
  ],
};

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

export function roleFit(playerRoles: string[], role: string): number {
  if (playerRoles.includes(role)) return 1;
  if (playerRoles.some((r) => RELATED[r]?.includes(role))) return 0.92;
  if (role === 'GK' || playerRoles[0] === 'GK') return 0.35;
  return 0.8;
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
