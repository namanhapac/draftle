// Shapes the game room reads from Supabase, plus small shared helpers.
import type { Player } from '@/lib/engine/types';
import type { Look } from '@/lib/kit';
import type { InjuryHold } from '@/lib/live-shared';

/** Who runs a club: a person (their manager figurine) or a bot. Keyed by club id. */
export interface Manager { name: string; look: Look | null; bot: boolean; staff?: boolean }

export interface Game {
  id: string; name: string; mode: 'league' | 'tournament' | 'quick'; status: 'lobby' | 'drafting' | 'in_season' | 'finished' | 'cancelled';
  host_id: string; lobby_code: string; min_players: number; max_players: number; squad_size: number; budget_m: number;
  draft_type: string; pick_seconds: number; pick_no: number; pick_deadline: string | null; draft_starts_at?: string | null; is_public?: boolean; region?: string | null; legs?: number; knockout?: string; fill_bots?: boolean; bot_level?: string; team_talks?: boolean; injured_players?: boolean; test_engine?: boolean;
  /** The game played after this one with the same clubs, and the one this follows. */
  /** A quick game between two people: when it is cancelled if neither presses Ready (null while either is ready). */
  cancel_at?: string | null;
  rematch_id?: string | null; rematch_of?: string | null;
}
export interface Club {
  id: string; name: string; short_code: string; owner_id: string | null; draft_position: number | null; budget_left_m: number;
  is_bot: boolean; manager_name: string | null; manager_look: unknown; philosophy: string | null;
  primary_color: string; secondary_color: string; club_look?: unknown; nickname?: string | null; founded?: number | null; home_ground: string | null; formation: string; starting_xi: string[]; bench: string[];
  /** The manager who left this club to a bot. */
  left_by?: { name: string | null; look: unknown } | null;
  mentality: string; tactics: Record<string, string> | null; xi_roles?: string[] | null; set_pieces?: Record<string, string> | null;
}
export interface Pick { id: number; club_id: string; footballer_id: string; pick_no: number; price_m: number; auto: boolean }
export interface Footballer { id: string; name: string; short_name: string; nation: string; roles: string[]; price_m: number; club: string | null; overall: number | null; position: string | null;
  form: number | string; attrs?: Player['attrs'] | null; season_stats: { apps: number; minutes: number; rating: number | null; goals: number; assists: number; recent?: number[]; out?: { type: string; reason: string } | null } | null }
/** Out of his club's next real match (doubtful still counts as fit). Same rule as _injured in the database. */
export const isInjured = (f: Footballer) => f.season_stats?.out?.type === 'Missing Fixture';
export interface Fixture {
  id: string; matchday: number; home_club_id: string; away_club_id: string; status: string; home_score: number | null; away_score: number | null;
  stage: 'league' | 'group' | 'semi' | 'final'; group_label: string | null; home_pens: number | null; away_pens: number | null; winner_club_id: string | null;
}
export interface SquadPlayer { id: string; name: string; short_name: string; nation: string; roles: string[]; attrs: Player['attrs']; overall: number | null; kit_number: number | null; foot?: string | null; weak_foot?: number | null; traits?: string[] | null }

/** The bits of a live match the game room needs (see live_matches). */
export interface LiveLite { fixture_id: string; phase: 'pregame' | 'first_half' | 'halftime' | 'second_half' | 'done'; home_ready: boolean; away_ready: boolean; phase_at: string; paused: boolean; speed: 'slow' | 'normal' | 'fast'; anchor_at: string | null; starts_at: string | null; held_left?: number | null; injury?: InjuryHold | null }
export const LIVE_LITE = 'fixture_id, phase, home_ready, away_ready, phase_at, paused, speed, anchor_at, starts_at, held_left, injury';
export const isLive = (l?: LiveLite) => !!l && (l.phase === 'first_half' || l.phase === 'halftime' || l.phase === 'second_half');

export const CLUB_COLUMNS =
  'id, name, short_code, owner_id, is_bot, manager_name, manager_look, philosophy, draft_position, budget_left_m, primary_color, secondary_color, club_look, nickname, founded, home_ground, formation, starting_xi, bench, mentality, tactics, xi_roles, set_pieces, left_by';
export const FIXTURE_COLUMNS =
  'id, matchday, home_club_id, away_club_id, status, home_score, away_score, stage, group_label, home_pens, away_pens, winner_club_id';

/** Which draft position picks at overall pick p (snake order). */
export const snake = (p: number, n: number) => (Math.floor(p / n) % 2 === 0 ? p % n : n - 1 - (p % n));

export const MODE_LABEL = { league: 'League', tournament: 'Tournament', quick: 'Quick game' } as const;

export interface TableRow { club: Club; p: number; w: number; d: number; l: number; gf: number; ga: number; pts: number; form: ('W' | 'D' | 'L')[] }

/** League or group table from played league/group fixtures. */
export function tableFor(members: Club[], fixtures: Fixture[], group: string | null): TableRow[] {
  return members
    .map((c) => {
      const row: TableRow = { club: c, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [] };
      for (const f of fixtures) {
        if (f.status !== 'played' || (f.stage !== 'league' && f.stage !== 'group') || f.group_label !== group) continue;
        if (f.home_club_id !== c.id && f.away_club_id !== c.id) continue;
        const home = f.home_club_id === c.id;
        const gf = (home ? f.home_score : f.away_score) ?? 0;
        const ga = (home ? f.away_score : f.home_score) ?? 0;
        row.p++; row.gf += gf; row.ga += ga;
        if (gf > ga) { row.w++; row.pts += 3; row.form.push('W'); } else if (gf === ga) { row.d++; row.pts += 1; row.form.push('D'); } else { row.l++; row.form.push('L'); }
      }
      row.form = row.form.slice(-5);
      return row;
    })
    .sort((a, b) => b.pts - a.pts || b.gf - b.ga - (a.gf - a.ga) || b.gf - a.gf || (a.club.draft_position ?? 0) - (b.club.draft_position ?? 0));
}

export function tablesFor(clubs: Club[], fixtures: Fixture[]) {
  const groups = [...new Set(fixtures.filter((f) => f.stage === 'group').map((f) => f.group_label as string))].sort();
  if (!groups.length) return [{ title: 'Table', rows: tableFor(clubs, fixtures, null) }];
  return groups.map((g) => ({
    title: `Group ${g}`,
    rows: tableFor(clubs.filter((c) => fixtures.some((f) => f.group_label === g && (f.home_club_id === c.id || f.away_club_id === c.id))), fixtures, g),
  }));
}

export const stageLabel = (f: Fixture) =>
  f.stage === 'final' ? 'Final' : f.stage === 'semi' ? 'Semi-final' : f.stage === 'group' ? `Group ${f.group_label} · MD ${f.matchday}` : `Matchday ${f.matchday}`;
