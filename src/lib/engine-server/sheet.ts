// Turns database rows into engine TeamSheets.
import { FORMATIONS, roleFit } from '../engine/formations.ts';
import { validDuty } from '../engine/duties.ts';
import type { Mentality, Philosophy, Player, Role, TeamSheet } from '../engine/types.ts';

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
  philosophy?: string | null;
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
  };
}

const strength = (p: Player) => {
  const a = p.attrs;
  return a.attacking + a.creativity + a.defending + a.physical + a.mental + (p.roles[0] === 'GK' ? a.goalkeeping * 3 : 0);
};

/** Best XI for a formation: fill the slots greedily by role fit x strength. */
export function autoXI(players: Player[], formation: string): string[] {
  const slots = FORMATIONS[formation] ?? FORMATIONS['4-3-3'];
  const used = new Set<string>();
  const xi: string[] = new Array(slots.length);
  // fill the hardest slots first (GK, then by how few natural options exist)
  const order = slots
    .map((s, i) => ({ s, i, options: players.filter((p) => p.roles.includes(s.role)).length }))
    .sort((a, b) => (a.s.role === 'GK' ? -1 : b.s.role === 'GK' ? 1 : a.options - b.options));
  for (const { s, i } of order) {
    let best: Player | null = null;
    let bestScore = -Infinity;
    for (const p of players) {
      if (used.has(p.id)) continue;
      const score = roleFit(p.roles, s.role) * strength(p);
      if (score > bestScore) {
        best = p;
        bestScore = score;
      }
    }
    if (best) {
      used.add(best.id);
      xi[i] = best.id;
    }
  }
  return xi;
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

/** Build a team sheet from a club and its drafted players. */
export function buildSheet(club: ClubRow, squad: FootballerRow[]): TeamSheet {
  const players = squad.map(toPlayer);
  if (players.length < 11) throw new Error(`${club.name} has only ${players.length} players`);
  const ids = new Set(players.map((p) => p.id));
  const formation = FORMATIONS[club.formation] ? club.formation : '4-3-3';
  const chosen = (club.starting_xi ?? []).filter((id) => ids.has(id));
  const startingXI = chosen.length === 11 && new Set(chosen).size === 11 ? chosen : autoXI(players, formation);
  const onPitch = new Set(startingXI);
  const bench = (club.bench?.length ? club.bench : players.map((p) => p.id)).filter((id) => ids.has(id) && !onPitch.has(id)).slice(0, 9);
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
    ...(PHILOSOPHIES.includes(club.philosophy as Philosophy) ? { philosophy: club.philosophy as Philosophy } : {}),
  };
}
