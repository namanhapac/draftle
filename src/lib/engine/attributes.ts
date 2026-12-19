// Detailed attributes (1..20). Each one drives a specific action in the match
// engine: finishing for shots, crossing for crosses, pace for top speed, and
// so on. The six group attributes stay as the summary shown on cards and used
// for prices. A player without detailed attributes falls back to his groups,
// so old team sheets still play.

import type { Attributes } from './types.ts';

export const DETAIL_KEYS = [
  'finishing', 'heading', 'longShots', 'offTheBall',
  'passing', 'vision', 'crossing', 'dribbling', 'firstTouch',
  'pace', 'acceleration', 'strength', 'stamina',
  'tackling', 'marking', 'anticipation',
  'composure', 'decisions', 'aggression',
] as const;

export type DetailKey = (typeof DETAIL_KEYS)[number];
export type GroupKey = keyof Attributes;
export type AnyAttr = GroupKey | DetailKey;

export const DETAIL_LABELS: Record<DetailKey, string> = {
  finishing: 'Finishing', heading: 'Heading', longShots: 'Long shots', offTheBall: 'Off the ball',
  passing: 'Passing', vision: 'Vision', crossing: 'Crossing', dribbling: 'Dribbling', firstTouch: 'First touch',
  pace: 'Pace', acceleration: 'Acceleration', strength: 'Strength', stamina: 'Stamina',
  tackling: 'Tackling', marking: 'Marking', anticipation: 'Anticipation',
  composure: 'Composure', decisions: 'Decisions', aggression: 'Aggression',
};

/** Which group a detailed attribute falls back to when it is missing. */
const FALLBACK: Record<DetailKey, (a: Attributes) => number> = {
  finishing: (a) => a.attacking,
  heading: (a) => (a.attacking + a.physical) / 2,
  longShots: (a) => a.attacking,
  offTheBall: (a) => a.attacking,
  passing: (a) => a.creativity,
  vision: (a) => a.creativity,
  crossing: (a) => a.creativity,
  dribbling: (a) => a.creativity,
  firstTouch: (a) => a.creativity,
  pace: (a) => a.physical,
  acceleration: (a) => a.physical,
  strength: (a) => a.physical,
  stamina: (a) => a.physical,
  tackling: (a) => a.defending,
  marking: (a) => a.defending,
  anticipation: (a) => (a.defending + a.mental) / 2,
  composure: (a) => a.mental,
  decisions: (a) => a.mental,
  aggression: (a) => a.mental,
};

export type FullAttributes = Attributes & Partial<Record<DetailKey, number>>;

/** A player's value for any attribute, group or detailed. */
export function attrOf(a: FullAttributes, k: AnyAttr): number {
  const v = (a as unknown as Record<string, number | undefined>)[k];
  if (typeof v === 'number') return v;
  return FALLBACK[k as DetailKey]?.(a) ?? 10;
}

/**
 * How much playing out of position affects an attribute. Reading the game
 * (positioning, decisions, timing) suffers most, technique a little, and pace
 * or strength not at all.
 */
export const FAMILIARITY_WEIGHT: Partial<Record<AnyAttr, number>> = {
  mental: 1, decisions: 1, anticipation: 1, marking: 1, offTheBall: 1, composure: 0.6, defending: 0.8, creativity: 0.5, attacking: 0.5,
  vision: 0.7, passing: 0.4, crossing: 0.4, tackling: 0.5, finishing: 0.4, longShots: 0.3, dribbling: 0.3, firstTouch: 0.3, heading: 0.3,
  goalkeeping: 1,
  physical: 0, pace: 0, acceleration: 0, strength: 0, stamina: 0, aggression: 0,
};

/** The group each detailed attribute belongs to (for manager philosophy etc.). */
export const GROUP_OF: Record<DetailKey, GroupKey> = {
  finishing: 'attacking', heading: 'attacking', longShots: 'attacking', offTheBall: 'attacking',
  passing: 'creativity', vision: 'creativity', crossing: 'creativity', dribbling: 'creativity', firstTouch: 'creativity',
  pace: 'physical', acceleration: 'physical', strength: 'physical', stamina: 'physical',
  tackling: 'defending', marking: 'defending', anticipation: 'defending',
  composure: 'mental', decisions: 'mental', aggression: 'mental',
};
export const groupOf = (k: AnyAttr): GroupKey => (k in GROUP_OF ? GROUP_OF[k as DetailKey] : (k as GroupKey));
