// The daily draft: one deal a day for everyone. A day runs from midnight to midnight UTC.
import type { ResultCard } from './card.ts';

const DAY = 86400_000;
/** Seeds above this belong to a day; every other draft uses one up to it. */
export const LAST_SEED = 1_000_000;
/** A draft begun before midnight can still be played this long after it. */
const GRACE = 30 * 60_000;

export const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const dailySeed = (day: string) => LAST_SEED + Date.parse(day) / DAY;
export const dailyOpen = (day: string, now: number) => day === dayOf(now) || day === dayOf(now - GRACE);
/** Hours, or minutes in the last hour, until the next cards. */
export function untilNext(now: number): string {
  const min = Math.ceil((DAY - (now % DAY)) / 60_000);
  return min > 60 ? `${Math.floor(min / 60)} h` : `${min} min`;
}

/** A line of the day's table (daily_table). */
export interface DailyRow { place: number; players: number; me: boolean; manager: string | null; manager_look: unknown; code: string; card: ResultCard }
