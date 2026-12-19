// Tactical familiarity: how well a team knows a formation. Everyone in a game
// starts the season at the same level; each match played in a shape teaches
// it, and shapes left unused slowly fade. In the engine an unfamiliar shape
// hits reading the game (positioning, decisions, timing runs) across the
// team, like playing out of position but smaller.

export const FAMILIARITY = {
  start: 0.4, // every shape at the start of a game
  learn: 0.35, // share of the gap to 1 closed by each match in the shape
  fade: 0.08, // share lost by each match played in another shape
  floor: 0.4, // fading never goes below where everyone started
  effect: 0.12, // attribute hit at 0 familiarity, for full-weight attributes
};

export interface ShapeFamiliarity {
  base: number; // for shapes never played
  shapes: Record<string, number>;
}

/** Familiarity from the formations a club has played, oldest first. */
export function familiarityFrom(history: string[]): ShapeFamiliarity {
  const F = FAMILIARITY;
  const shapes: Record<string, number> = {};
  for (const f of history) {
    for (const k of Object.keys(shapes)) if (k !== f) shapes[k] = Math.max(F.floor, shapes[k] - F.fade * (shapes[k] - F.floor));
    const cur = shapes[f] ?? F.start;
    shapes[f] = cur + (1 - cur) * F.learn;
  }
  return { base: F.start, shapes };
}

export function shapeFamiliarity(fam: ShapeFamiliarity | undefined, formation: string): number {
  if (!fam) return 1;
  return fam.shapes[formation] ?? fam.base;
}
