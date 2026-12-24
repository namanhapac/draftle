// Player traits: habits that make two players with the same numbers play
// differently (spatial-0.19). A trait never adds goals by itself: it changes
// what a player tries, or how well he does one narrow thing, and the match
// follows from that. Kept in footballers.traits as these keys; the importer
// maps them from the ratings snapshot (scripts/import-fc-snapshot.ts).

export const TRAITS = {
  long_shots: { name: 'Shoots from distance', says: 'Has a go from outside the box, and hits it hard.' },
  curls_shots: { name: 'Curls his shots', says: 'Bends the ball round the keeper with his good foot.' },
  killer_pass: { name: 'Tries the killer pass', says: 'Looks for the runner behind the defence.' },
  long_passes: { name: 'Hits long passes', says: 'Switches play and finds runners from deep.' },
  whips_crosses: { name: 'Whips crosses in', says: 'Crosses early, with more pace and bend.' },
  runs_at_men: { name: 'Runs at defenders', says: 'Takes his man on instead of passing.' },
  attacks_headers: { name: 'Attacks headers', says: 'First to the ball in the air, in both boxes.' },
  reads_passes: { name: 'Reads passes', says: 'Sees a pass early and cuts it out.' },
  dives_in: { name: 'Dives into tackles', says: 'Goes to ground often: wins more, fouls more.' },
  stays_on_feet: { name: 'Stays on his feet', says: 'Waits and holds his man up: fewer tackles, fewer fouls.' },
  plays_rough: { name: 'Plays rough', says: 'Strong in every duel, and close to a card.' },
  never_stops: { name: 'Never stops running', says: 'Tires more slowly than others.' },
  dead_ball: { name: 'Set-piece specialist', says: 'More accurate from free kicks, corners and penalties.' },
  sweeps: { name: 'Comes off his line', says: 'Leaves his goal to clear balls behind the defence.' },
  claims_crosses: { name: 'Claims crosses', says: 'Comes for high balls in his box.' },
} as const;

export type Trait = keyof typeof TRAITS;

export function isTrait(v: unknown): v is Trait {
  return typeof v === 'string' && Object.hasOwn(TRAITS, v);
}
