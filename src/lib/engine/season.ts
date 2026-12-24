// What a club carries from one match to the next: legs that haven't fully
// recovered, and how well the team knows each formation. Both are worked out
// from the matches already stored, so nothing has to be saved or repaired.
//
// A single match (a quick game, the first matchday, the daily draft) has no
// history: everyone is fresh and every shape is known.

export const SEASON = {
  /** Share of the energy spent in a match that is still missing at the next kick-off. */
  carry: 0.3,
  /** Energy a full match costs when an old match didn't record it. */
  perMinute: 0.25,
  shape: {
    /** A shape the club hasn't used since the season began. */
    unknown: 0.4,
    /** Share of the gap to fully known that each match in the shape closes. */
    learn: 0.4,
    /** Share of what was learned that a match in another shape takes away. */
    fade: 0.08,
    /** What a shape nobody knows costs the attributes that read the game. */
    effect: 0.12,
  },
};

export interface ShapeFamiliarity {
  base: number; // for shapes never played
  shapes: Record<string, number>;
}

/** One stored match, from one club's side. */
export interface PlayedMatch {
  formation: string;
  lines: { id: string; minutes?: number; energy?: number }[];
}

export interface SeasonState {
  /** Energy at the next kick-off, for players who aren't fresh (100). */
  condition: Record<string, number>;
  /** Absent until a match has been played. */
  familiarity?: ShapeFamiliarity;
}

/** Where a club stands before its next match, from the matches it has played, oldest first. */
export function seasonState(played: PlayedMatch[]): SeasonState {
  if (!played.length) return { condition: {} };
  const tired = new Map<string, number>(); // energy missing at kick-off
  for (const m of played) {
    for (const l of m.lines) {
      const end = l.energy ?? 100 - (tired.get(l.id) ?? 0) - (l.minutes ?? 0) * SEASON.perMinute;
      tired.set(l.id, SEASON.carry * (100 - Math.max(25, Math.min(100, end))));
    }
  }
  const condition: Record<string, number> = {};
  for (const [id, t] of tired) if (Math.round(t) > 0) condition[id] = 100 - Math.round(t);

  // The shape a club opens the season with is the one it trained; the others have to be learned.
  const S = SEASON.shape;
  const shapes: Record<string, number> = { [played[0].formation]: 1 };
  for (const { formation: f } of played) {
    for (const k of Object.keys(shapes)) if (k !== f) shapes[k] -= S.fade * (shapes[k] - S.unknown);
    const cur = shapes[f] ?? S.unknown;
    shapes[f] = cur + (1 - cur) * S.learn;
  }
  return { condition, familiarity: { base: S.unknown, shapes } };
}

/**
 * What a player's legs are worth over a match he starts at this energy, 1 when
 * fresh: the engine's own energy curve, read halfway through a normal match.
 */
export function legsWorth(energy: number): number {
  const at = (e: number) => 1 - 0.4 * (1 - (e - 11) / 100) ** 1.5;
  return at(energy) / at(100);
}

/** 0..1: how well a team knows a formation. */
export function shapeKnown(fam: ShapeFamiliarity | undefined, formation: string): number {
  return fam ? fam.shapes[formation] ?? fam.base : 1;
}
