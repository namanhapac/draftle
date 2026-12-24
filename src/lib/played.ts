import type { PlayedMatch } from './engine/season.ts';

// A club's played matches as the season module reads them. The server (at
// kick-off) and the lineup screen both use this, so they always agree.

export const PLAYED_COLUMNS = 'fixture_id, player_lines, home_formation:home_sheet->>formation, away_formation:away_sheet->>formation';

export interface StoredLines {
  fixture_id: string;
  home_formation?: string | null;
  away_formation?: string | null;
  player_lines: { id: string; team: 0 | 1; minutes?: number; energy?: number }[];
}

/** `fixtures` are the club's played fixtures, oldest first. */
export function playedMatches(clubId: string, fixtures: { id: string; home_club_id: string }[], stored: StoredLines[]): PlayedMatch[] {
  const by = new Map(stored.map((m) => [m.fixture_id, m]));
  return fixtures.flatMap((f) => {
    const m = by.get(f.id);
    const team = f.home_club_id === clubId ? 0 : 1;
    const formation = team ? m?.away_formation : m?.home_formation;
    return m && formation ? [{ formation, lines: m.player_lines.filter((l) => l.team === team) }] : [];
  });
}
