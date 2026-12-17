// Fictional draft prices (in millions) from engine attributes.
// Placeholder until the ratings import has a proper value model.
import type { Player } from '../engine/types.ts';

export function overall(p: Player): number {
  const a = p.attrs;
  const role = p.roles[0];
  if (role === 'GK') return a.goalkeeping * 0.65 + a.mental * 0.25 + a.physical * 0.1;
  const main =
    role === 'CB' || role === 'LB' || role === 'RB' || role === 'DM'
      ? a.defending * 0.5 + a.creativity * 0.2 + a.attacking * 0.05
      : role === 'ST'
        ? a.attacking * 0.55 + a.creativity * 0.15 + a.defending * 0.05
        : a.creativity * 0.4 + a.attacking * 0.3 + a.defending * 0.05;
  return main + a.physical * 0.12 + a.mental * 0.13;
}

export function priceFor(p: Player): number {
  const ovr = overall(p); // roughly 6..19
  const t = Math.max(0, (ovr - 6) / 13);
  // 200M for 18 players: stars ~40-55M, squad players ~2-8M
  return Math.max(1, Math.min(60, Math.round(t ** 3 * 70 + p.form + 1)));
}
