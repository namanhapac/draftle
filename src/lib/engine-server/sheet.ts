// Turns database rows into engine TeamSheets.
import { FORMATIONS } from '../engine/formations.ts';
import { bestXI } from '../engine/selection.ts';
import { validDuty } from '../engine/duties.ts';
import type { SeasonState } from '../engine/season.ts';
import { isTrait } from '../engine/traits.ts';
import type { Mentality, Philosophy, Player, Role, SetPieceTakers, TeamSheet } from '../engine/types.ts';

export interface FootballerRow {
  id: string;
  name: string;
  short_name: string;
  nation: string;
  roles: string[];
  attrs: Player['attrs'];
  form: number | string;
  splits: Player['splits'] | null;
  spells: Player['spells'];
  kit_number: number | null;
  foot?: string | null;
  weak_foot?: number | null;
  traits?: string[] | null;
}

export interface ClubRow {
  id: string;
  name: string;
  short_code: string;
  formation: string;
  starting_xi: string[];
  bench: string[];
  mentality: string;
  tactics: Record<string, string>;
  xi_roles?: string[] | null;
  set_pieces?: Record<string, string> | null;
  philosophy?: string | null;
  owner_id?: string | null;
  is_bot?: boolean | null;
}

const PHILOSOPHIES: Philosophy[] = ['fiery', 'cool', 'motivator', 'showman', 'oldschool', 'gambler'];

export function toPlayer(f: FootballerRow): Player {
  return {
    id: f.id,
    number: f.kit_number ?? undefined,
    name: f.name,
    shortName: f.short_name,
    nation: f.nation,
    roles: f.roles as Role[],
    attrs: f.attrs,
    form: Number(f.form),
    splits: f.splits ?? undefined,
    spells: f.spells ?? [],
    ...(f.foot ? { foot: f.foot.startsWith('L') ? 'L' as const : 'R' as const, weakFoot: f.weak_foot ?? 3 } : {}),
    ...(f.traits?.length ? { traits: f.traits.filter(isTrait) } : {}),
  };
}

/** Best XI for a formation, by position-specific attributes and familiarity. */
export function autoXI(players: Player[], formation: string, condition?: Record<string, number>): string[] {
  return bestXI(players, formation, condition);
}

// Only known instructions reach the engine; anything else falls back to the middle option.
export const TACTIC_OPTIONS = {
  pressing: ['low', 'mid', 'high'],
  tempo: ['slow', 'normal', 'fast'],
  width: ['narrow', 'normal', 'wide'],
  line: ['deep', 'normal', 'high'],
} as const;

function cleanTactics(t: Record<string, string> | null): TeamSheet['tactics'] {
  const out: Record<string, string> = {};
  for (const [k, opts] of Object.entries(TACTIC_OPTIONS)) {
    const v = t?.[k];
    if (v && (opts as readonly string[]).includes(v)) out[k] = v;
  }
  return out as TeamSheet['tactics'];
}

export const TAKER_KEYS = ['penalties', 'freeKicks', 'cornersLeft', 'cornersRight'] as const;

export const CORNER_PLANS = ['near', 'far', 'short'] as const;

/** Only the four known set pieces, each with a player who passes the check, and a known corner plan. */
export function cleanTakers(t: SetPieceTakers | Record<string, unknown> | null | undefined, ok: (id: string) => boolean): SetPieceTakers {
  const out: SetPieceTakers = {};
  for (const k of TAKER_KEYS) {
    const id = (t as Record<string, unknown> | null | undefined)?.[k];
    if (typeof id === 'string' && ok(id)) out[k] = id;
  }
  const plan = CORNER_PLANS.find((p) => p === (t as Record<string, unknown> | null | undefined)?.cornerPlan);
  if (plan) out.cornerPlan = plan;
  return out;
}

/** Build a team sheet from a club and its drafted players. */
export function buildSheet(club: ClubRow, squad: FootballerRow[], season?: SeasonState): TeamSheet {
  const players = squad.map(toPlayer);
  if (players.length < 11) throw new Error(`${club.name} has only ${players.length} players`);
  const ids = new Set(players.map((p) => p.id));
  const formation = FORMATIONS[club.formation] ? club.formation : '4-3-3';
  const chosen = (club.starting_xi ?? []).filter((id) => ids.has(id));
  const startingXI = chosen.length === 11 && new Set(chosen).size === 11 ? chosen : autoXI(players, formation, season?.condition);
  const onPitch = new Set(startingXI);
  const bench = (club.bench?.length ? club.bench : players.map((p) => p.id)).filter((id) => ids.has(id) && !onPitch.has(id)).slice(0, 9);
  const takers = cleanTakers(club.set_pieces, (id) => onPitch.has(id) || bench.includes(id));
  const mentality = (['defensive', 'balanced', 'attacking'].includes(club.mentality) ? club.mentality : 'balanced') as Mentality;
  return {
    name: club.name,
    short: club.short_code,
    players: players.filter((p) => onPitch.has(p.id) || bench.includes(p.id)),
    formation,
    startingXI,
    // roles only carry over when the saved XI is the one being used
    xiRoles: FORMATIONS[formation].map((s, i) => validDuty(s, startingXI === chosen ? club.xi_roles?.[i] : null)),
    bench,
    mentality,
    tactics: cleanTactics(club.tactics),
    ...(Object.keys(takers).length ? { takers } : {}),
    ...(PHILOSOPHIES.includes(club.philosophy as Philosophy) ? { philosophy: club.philosophy as Philosophy } : {}),
    ...(season && Object.keys(season.condition).length ? { condition: season.condition } : {}),
    ...(season?.familiarity ? { familiarity: season.familiarity } : {}),
    ...(club.owner_id && !club.is_bot ? { managed: true } : {}),
  };
}
