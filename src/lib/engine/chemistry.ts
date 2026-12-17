// Chemistry links between pairs of players (0 to 3).
//
// Built from: shared seasons at the same club or national team (more recent
// counts more), the same nationality, and optional hand-set bonuses for known
// partnerships. A later version will add "how well they did together" from
// on-pitch stats when both played (goals/assists/results vs their usual level).

import type { Player, Slot } from './types.ts';
import { slotsInteract } from './formations.ts';

export const CURRENT_SEASON = 2026;

function sharedSeasons(a: Player, b: Player): number {
  let score = 0;
  for (const sa of a.spells) {
    for (const sb of b.spells) {
      if (sa.team !== sb.team) continue;
      const from = Math.max(sa.from, sb.from);
      const to = Math.min(sa.to, sb.to);
      for (let y = from; y <= to; y++) {
        const age = CURRENT_SEASON - y; // 0 = this season
        const recency = age <= 0 ? 1 : age <= 2 ? 0.75 : age <= 5 ? 0.45 : 0.2;
        const isNational = sa.team.startsWith('NT:');
        score += recency * (isNational ? 0.5 : 1);
      }
    }
  }
  return score;
}

/** Link strength 0..3 for a pair. */
export function link(a: Player, b: Player): number {
  let v = 0;
  const shared = sharedSeasons(a, b);
  if (shared > 0) v += Math.min(2.5, 0.6 + shared * 0.45);
  if (a.nation === b.nation) v += 0.5;
  v += a.manualLinks?.[b.id] ?? 0;
  v += b.manualLinks?.[a.id] ?? 0;
  return Math.max(0, Math.min(3, v));
}

export interface LinkInfo {
  a: string;
  b: string;
  value: number;
}

/** All links between players in interacting slots (what the pitch view draws). */
export function teamLinks(onPitch: { player: Player; slot: Slot }[]): LinkInfo[] {
  const out: LinkInfo[] = [];
  for (let i = 0; i < onPitch.length; i++) {
    for (let j = i + 1; j < onPitch.length; j++) {
      const p = onPitch[i];
      const q = onPitch[j];
      if (!slotsInteract(p.slot, q.slot)) continue;
      out.push({ a: p.player.id, b: q.player.id, value: link(p.player, q.player) });
    }
  }
  return out;
}

/**
 * Team chemistry multiplier. Average link of interacting pairs (0..3) maps to
 * 1.00..1.045, so chemistry helps but never decides a match on its own.
 */
export function chemistryMultiplier(links: LinkInfo[]): number {
  if (links.length === 0) return 1;
  const avg = links.reduce((s, l) => s + l.value, 0) / links.length;
  return 1 + 0.015 * avg;
}
