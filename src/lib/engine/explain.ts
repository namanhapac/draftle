// What a role or an instruction does, in words, for the lineup editor. Role
// lines are read off the numbers the engine plays with (duties.ts), so they
// can't drift from it. Tactic lines say what each choice gives and what it
// costs in engine 0.18: each was played 60-120 times against the default plan
// with the same players, and set against 60 matches of default v default. Only
// differences that stood out from chance are written down (the space a high
// line leaves is where the line stands). Measure again when the engine changes.

import { DUTY_BY_KEY, dutyMods, type DutyMods } from './duties.ts';
import { attrOf, type AnyAttr, type FullAttributes } from './attributes.ts';
import type { SetPieceTakers } from './types.ts';

/** One effect: how far from the standard role it is (for ordering) and how to say it. */
type Say = (m: DutyMods, keeper: boolean) => [number, string] | null;

const ratio = (v: number) => Math.abs(Math.log(v)) / Math.log(1.3);
const more = (k: keyof DutyMods, at: number, text: string, lots?: [number, string]): Say => (m) =>
  m[k] >= at ? [ratio(m[k]), lots && m[k] >= lots[0] ? lots[1] : text] : null;
const less = (k: keyof DutyMods, at: number, text: string): Say => (m) => (m[k] <= at ? [ratio(m[k]), text] : null);

const SAYS: Say[] = [
  (m) => (m.depth >= 7 ? [3, 'much higher up'] : m.depth >= 3 ? [2, 'higher up'] : m.depth <= -7 ? [3, 'drops into midfield'] : m.depth <= -4 ? [2, 'plays deeper'] : null),
  (m, gk) => (gk || m.defDepth === 0 ? null : m.defDepth >= 3 ? [1.2, 'steps out to defend'] : m.defDepth <= -2 && m.depth > -4 ? [1, 'sits deeper without the ball'] : null),
  (m) => (m.width <= 0.5 ? [3, 'tucks inside'] : m.width <= 0.85 ? [1.5, 'drifts inside'] : m.width >= 1.2 ? [1.5, 'pulls out wide'] : null),
  more('overlap', 1.3, 'overlaps a lot'),
  less('overlap', 0.4, 'rarely overlaps'),
  more('runs', 1.25, 'more runs forward', [1.7, 'runs forward a lot']),
  less('runs', 0.7, 'few runs forward'),
  more('box', 1.15, 'attacks crosses'),
  more('shot', 1.1, 'shoots more'),
  less('shot', 0.87, 'shoots less'),
  (m, gk) => (gk ? null : more('through', 1.2, 'more killer passes')(m, gk)),
  less('through', 0.8, 'fewer risky passes'),
  more('cross', 1.2, 'crosses more'),
  less('cross', 0.8, 'crosses less'),
  more('carry', 1.15, 'dribbles more'),
  less('carry', 0.8, 'dribbles less'),
  (m, gk) => (gk ? null : more('safe', 1.1, 'keeps it simple')(m, gk)),
  more('press', 1.15, 'hunts the ball'),
  less('press', 0.86, 'presses less'),
  more('rush', 1.2, 'comes off his line'),
  less('rush', 0.8, 'stays on his line'),
  (m) => (m.fatigue >= 1.05 ? [0, 'tires faster'] : m.fatigue <= 0.95 ? [0, 'stays fresher'] : null),
];

/** What a role changes against the position's standard role, biggest change first and the running cost last. */
export function roleEffects(key: string): string {
  const keeper = !!DUTY_BY_KEY.get(key)?.positions.includes('GK');
  const m = dutyMods(key);
  const out = SAYS.map((f) => f(m, keeper)).filter((x): x is [number, string] => !!x);
  if (!out.length) return 'The standard role, no extra instructions';
  const tired = out.filter((x) => x[0] === 0);
  const top = out.filter((x) => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 4);
  const s = [...top, ...tired].map((x) => x[1]).join(', ');
  return s[0].toUpperCase() + s.slice(1);
}

/** What a choice gives and what it costs. The middle options have neither. */
export interface Tradeoff { gain: string; cost: string }

export const TRADEOFFS: Record<string, Record<string, Tradeoff>> = {
  mentality: {
    defensive: { gain: 'Concedes fewer chances', cost: 'Fewer shots, more fouls' },
    attacking: { gain: 'More shots', cost: 'Less of the ball, tires faster' },
  },
  pressing: {
    low: { gain: 'Saves legs', cost: 'Fewer shots, concedes more' },
    high: { gain: 'Wins the ball higher up', cost: 'Tires fast, concedes more late' },
  },
  tempo: {
    slow: { gain: 'More of the ball', cost: 'Fewer shots' },
    fast: { gain: 'More shots', cost: 'Less of the ball' },
  },
  width: {
    narrow: { gain: 'Shorter passes', cost: 'Fewer switches of play' },
    wide: { gain: 'More crosses and switches', cost: 'More stray passes' },
  },
  line: {
    deep: { gain: 'Fewer balls in behind', cost: 'Fewer shots, more fouls' },
    high: { gain: 'More shots, wins it higher up', cost: 'Leaves space behind' },
  },
};

/** The skills each set piece rests on in the engine, best taker first. */
export const TAKER_SKILL: Record<keyof SetPieceTakers, AnyAttr[]> = {
  penalties: ['finishing', 'composure'],
  freeKicks: ['longShots', 'crossing'],
  cornersLeft: ['crossing'],
  cornersRight: ['crossing'],
};

/** How good a player is at a set piece, 1..20. */
export function takerSkill(attrs: FullAttributes, k: keyof SetPieceTakers): number {
  const keys = TAKER_SKILL[k];
  return Math.round(keys.reduce((s, a) => s + attrOf(attrs, a), 0) / keys.length);
}
