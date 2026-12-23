// The result card of a first match: what the result screen, the shared page and its picture show.
export interface CardClub { name: string; short: string; primary: string; secondary: string; look: unknown }
export interface ResultCard {
  clubs: [CardClub, CardClub];
  score: [number, number];
  goals: { id: string; name: string; minute: number; team: 0 | 1 }[];
  star: { id: string; name: string; role: string; rating: number | null };
  xi: string[];
}
export const verdict = ([a, b]: [number, number]) => (a > b ? 'Won it' : a < b ? 'Beaten' : 'All square');
/** Your goals for the card: one line per scorer. */
export function scorers(card: ResultCard, team: 0 | 1): string[] {
  const by = new Map<string, { name: string; mins: number[] }>();
  for (const g of card.goals) if (g.team === team) by.set(g.id, { name: g.name, mins: [...(by.get(g.id)?.mins ?? []), g.minute] });
  return [...by.values()].map((s) => `${s.name} ${s.mins.map((m) => `${m}'`).join(', ')}`);
}
