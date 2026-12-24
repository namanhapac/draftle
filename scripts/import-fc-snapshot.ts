// Builds the real draft pool from an EA SPORTS FC ratings snapshot and writes it
// as a SQL migration.
//
// Source: data/sources/fc27-<date>.csv (men's players in the top 5 leagues, plus
// anyone rated 82+ elsewhere so famous exceptions like Messi are in the pool).
// It is a community scrape of the FC 27 launch ratings, trimmed to that pool.
//
// Usage:
//   node --experimental-strip-types scripts/import-fc-snapshot.ts \
//     data/sources/fc27-2026-09-12.csv > supabase/migrations/<ts>_real_players.sql
//
// Mapping, in short:
//   * six engine attributes (1..20) are weighted averages of FC sub-ratings / 5
//   * roles from the FC position + alternate positions
//   * price from overall rating (exponential), nudged by age
//   * form starts at 0 until the real-form import (FotMob / Sofascore) exists
//   * spells = current club this season + national team, for chemistry

import { readFileSync } from 'node:fs';
import type { Trait } from '../src/lib/engine/traits.ts';
import type { Attributes, Role } from '../src/lib/engine/types.ts';

const SNAPSHOT_YEAR = 2026;

// ---------- CSV ----------
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

// ---------- names ----------
const LEAGUES: Record<string, string> = {
  'Premier League': 'Premier League',
  'LALIGA EA SPORTS': 'LaLiga',
  'Serie A Enilive': 'Serie A',
  Bundesliga: 'Bundesliga',
  "Ligue 1 McDonald's": 'Ligue 1',
  'ROSHN Saudi League': 'Saudi Pro League',
  'Liga Portugal': 'Liga Portugal',
  'Trendyol Süper Lig': 'Süper Lig',
  'Eredivisie': 'Eredivisie',
  'MLS': 'MLS',
};

// FC uses invented names for a few unlicensed clubs.
const CLUBS: Record<string, string> = {
  Latium: 'Lazio',
  'Bergamo Calcio': 'Atalanta',
  'Lombardia FC': 'Inter',
  'Milano FC': 'AC Milan',
  'FC Bayern München': 'Bayern Munich',
  'SSC Napoli': 'Napoli',
  'Paris SG': 'PSG',
};

const slug = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Commentary name: "van Dijk" -> "Van Dijk", "Fernández Gómez" -> "Fernández".
const PARTICLES = new Set(['van', 'von', 'de', 'da', 'di', 'do', 'dos', 'das', 'del', 'della', 'der', 'den', 'ter', 'ten', 'le', 'la', 'el', 'al', 'mac', 'st.']);
function shortLast(last: string): string {
  const w = last.trim().split(/\s+/).filter(Boolean);
  if (!w.length) return '';
  let i = 0;
  while (i < w.length - 1 && PARTICLES.has(w[i].toLowerCase())) i++;
  const out = w.slice(0, i + 1).join(' ');
  return out[0].toUpperCase() + out.slice(1);
}

const NATIONS: Record<string, string> = {
  Holland: 'Netherlands',
  'Korea Republic': 'South Korea',
  'Korea DPR': 'North Korea',
  'China PR': 'China',
  'Republic of Ireland': 'Ireland',
};

// ---------- roles ----------
const ROLE: Record<string, Role> = {
  GK: 'GK', CB: 'CB', LB: 'LB', LWB: 'LB', RB: 'RB', RWB: 'RB', CDM: 'DM', CM: 'CM',
  CAM: 'AM', LM: 'LW', RM: 'RW', LW: 'LW', RW: 'RW', ST: 'ST', CF: 'ST',
};

function rolesOf(pos: string, alt: string): Role[] {
  const out: Role[] = [];
  for (const p of [pos, ...alt.split(/[\s,]+/)]) {
    const r = ROLE[p.trim()];
    if (r && !out.includes(r)) out.push(r);
  }
  return out.length ? out : ['CM'];
}

// ---------- attributes ----------
type Row = Record<string, string>;
const n = (r: Row, k: string) => Number(r[k]) || 0;
function wavg(r: Row, parts: [string, number][]) {
  let s = 0, w = 0;
  for (const [k, wt] of parts) {
    const v = n(r, k);
    if (!v) continue;
    s += v * wt;
    w += wt;
  }
  return w ? s / w : 0;
}
// FC sub-ratings (about 30..99) to the engine's 1..20 scale. Defending is mapped
// more steeply so ball-playing midfielders don't defend like holding players.
const scale = (v: number, lo: number, step: number) => Math.max(1, Math.min(20, Math.round((v - lo) / step)));
const to20 = (v: number) => scale(v, 30, 3.4);
const def20 = (v: number) => scale(v, 38, 3);

function attrsOf(r: Row, isGk: boolean): Attributes {
  return {
    attacking: to20(wavg(r, [['attacking_finishing', 4], ['mentality_positioning', 2], ['power_shot_power', 1], ['power_long_shots', 1], ['attacking_volleys', 0.5], ['attacking_heading_accuracy', 0.5]])),
    creativity: to20(wavg(r, [['attacking_short_passing', 2], ['mentality_vision', 2], ['skill_long_passing', 1], ['attacking_crossing', 1], ['skill_ball_control', 1.5], ['skill_dribbling', 1.5], ['skill_curve', 0.5]])),
    defending: def20(wavg(r, [['defending_awareness', 2.5], ['defending_standing_tackle', 2], ['defending_sliding_tackle', 1], ['mentality_interceptions', 2], ['attacking_heading_accuracy', 0.5]])),
    physical: isGk
      ? to20(wavg(r, [['goalkeeping_diving', 1], ['goalkeeping_reflexes', 1], ['power_jumping', 1], ['power_strength', 1]]))
      : to20(wavg(r, [['movement_acceleration', 1.5], ['movement_sprint_speed', 1.5], ['power_stamina', 1.5], ['power_strength', 1.5], ['movement_agility', 1], ['power_jumping', 0.5]])),
    mental: isGk
      ? to20(wavg(r, [['movement_reactions', 2], ['goalkeeping_positioning', 2], ['mentality_composure', 1]]))
      : to20(wavg(r, [['movement_reactions', 2], ['mentality_composure', 2], ['mentality_aggression', 0.5], ['mentality_vision', 0.5]])),
    goalkeeping: isGk
      ? to20(wavg(r, [['goalkeeping_diving', 1.5], ['goalkeeping_handling', 1.5], ['goalkeeping_positioning', 1.5], ['goalkeeping_reflexes', 2], ['goalkeeping_kicking', 0.5]]))
      : 1,
  };
}

// Detailed attributes (see src/lib/engine/attributes.ts): one or two FC
// sub-ratings each, on the same 1..20 scale. Defensive ones use the steeper map.
function detailOf(r: Row): Record<string, number> {
  const t = (cols: [string, number][]) => to20(wavg(r, cols));
  const d = (cols: [string, number][]) => def20(wavg(r, cols));
  return {
    finishing: t([['attacking_finishing', 3], ['attacking_volleys', 0.5]]),
    heading: t([['attacking_heading_accuracy', 2], ['power_jumping', 1]]),
    longShots: t([['power_long_shots', 2], ['power_shot_power', 1]]),
    offTheBall: t([['mentality_positioning', 1]]),
    passing: t([['attacking_short_passing', 2], ['skill_long_passing', 1]]),
    vision: t([['mentality_vision', 1]]),
    crossing: t([['attacking_crossing', 2], ['skill_curve', 0.5]]),
    dribbling: t([['skill_dribbling', 2], ['movement_agility', 1], ['movement_balance', 0.5]]),
    firstTouch: t([['skill_ball_control', 1]]),
    pace: t([['movement_sprint_speed', 1]]),
    acceleration: t([['movement_acceleration', 1]]),
    strength: t([['power_strength', 1]]),
    stamina: t([['power_stamina', 1]]),
    tackling: d([['defending_standing_tackle', 2], ['defending_sliding_tackle', 1]]),
    marking: d([['defending_awareness', 1]]),
    anticipation: t([['movement_reactions', 1], ['mentality_interceptions', 1]]),
    composure: t([['mentality_composure', 1]]),
    decisions: t([['movement_reactions', 1], ['mentality_vision', 0.5], ['mentality_composure', 0.5]]),
    aggression: t([['mentality_aggression', 1]]),
  };
}

// ---------- feet and traits ----------
// FC PlayStyles to our own traits (src/lib/engine/traits.ts). A "+" means the player is known for it.
const TRAIT_OF: Record<string, Trait> = {
  'Power Shot': 'long_shots', 'Finesse Shot': 'curls_shots', 'Incisive Pass': 'killer_pass', 'Long Ball Pass': 'long_passes', 'Pinged Pass': 'long_passes',
  'Whipped Pass': 'whips_crosses', Technical: 'runs_at_men', Trickster: 'runs_at_men', 'Precision Header': 'attacks_headers', 'Aerial Fortress': 'attacks_headers',
  Intercept: 'reads_passes', 'Slide Tackle': 'dives_in', Jockey: 'stays_on_feet', Bruiser: 'plays_rough', Enforcer: 'plays_rough', Relentless: 'never_stops',
  'Dead Ball': 'dead_ball', 'Rush Out': 'sweeps', 'Cross Claimer': 'claims_crosses',
};
const MAX_TRAITS = 4;
function traitsOf(playstyles: string): Trait[] {
  const all = playstyles.split(',').map((s) => s.trim()).filter(Boolean);
  // what he is known for first, so it survives the cut
  const ranked = [...all.filter((s) => s.endsWith('+')), ...all.filter((s) => !s.endsWith('+'))];
  const out = [...new Set(ranked.map((s) => TRAIT_OF[s.replace(/\++$/, '').trim()]).filter(Boolean))];
  // he can't both dive in and stay on his feet
  return out.filter((t) => !(t === 'stays_on_feet' && out.includes('dives_in'))).slice(0, MAX_TRAITS);
}

// ---------- price ----------
// 200M for an 18-player squad. A 91 costs ~60M, 86 ~24M, 82 ~12M, 78 ~6M, 72 ~3M.
function priceOf(ovr: number, age: number): number {
  const base = 60 * Math.exp((ovr - 91) / 5.4);
  const ageMul = age <= 21 ? 1.2 : age <= 24 ? 1.1 : age >= 34 ? 0.75 : age >= 31 ? 0.9 : 1;
  return Math.max(1, Math.min(80, Math.round(base * ageMul)));
}

// ---------- build ----------
const file = process.argv[2];
if (!file) throw new Error('usage: import-fc-snapshot.ts <csv> [--detail | --habits]');
// --detail: only merge the detailed attributes into existing players' attrs.
const detailOnly = process.argv.includes('--detail');
const details: string[] = [];
// --habits: only the weaker foot and traits.
const habitsOnly = process.argv.includes('--habits');
const habits: string[] = [];
const src = parseCsv(readFileSync(file, 'utf8'));

const q = (s: string | null | undefined) => (s == null || s === '' ? 'null' : `'${s.replace(/'/g, "''")}'`);
const j = (v: unknown) => `${q(JSON.stringify(v))}::jsonb`;

const seen = new Map<string, number>();
const rows: string[] = [];
for (const r of src) {
  const ovr = n(r, 'overall_rating');
  const birth = r.birthdate || null;
  const age = birth ? SNAPSHOT_YEAR - Number(birth.slice(0, 4)) : 27;
  const roles = rolesOf(r.position, r.alternate_positions);
  const isGk = roles[0] === 'GK';
  const full = `${r.first_name} ${r.last_name}`.trim();
  const name = r.common_name || full;
  const shortName = r.common_name || shortLast(r.last_name) || r.first_name;
  let id = slug(`${name}-${birth?.slice(0, 4) ?? ''}`);
  const dup = seen.get(id) ?? 0;
  seen.set(id, dup + 1);
  if (dup) id = `${id}-${dup + 1}`;
  const club = CLUBS[r.club] ?? r.club;
  const league = LEAGUES[r.league] ?? r.league;
  const nation = NATIONS[r.nationality] ?? r.nationality;
  const spells = [
    { team: club, from: SNAPSHOT_YEAR, to: SNAPSHOT_YEAR },
    { team: `NT:${nation}`, from: SNAPSHOT_YEAR, to: SNAPSHOT_YEAR },
  ];
  details.push(`(${q(id)}, ${j(detailOf(r))})`);
  const traits = traitsOf(r.playstyles);
  habits.push(`(${q(id)}, ${n(r, 'weak_foot') || 3}, '{${traits.join(',')}}')`);
  rows.push(
    `(${q(id)}, ${q(name)}, ${q(shortName)}, ${q(nation)}, ${q(club)}, ${q(league)}, ` +
      `array[${roles.map(q).join(',')}]::text[], ${j(attrsOf(r, isGk))}, 0, ${j(spells)}, ` +
      `${priceOf(ovr, age)}, ${ovr}, ${q(r.position)}, ${birth ? q(birth) : 'null'}, ${q(r.preferred_foot)}, ` +
      `${j({ ea: Number(r.player_id), ea_edition: r.edition, ea_snapshot: r.snapshot_date })})`,
  );
}

if (detailOnly) {
  console.log(`-- Generated by scripts/import-fc-snapshot.ts --detail from ${file.split('/').pop()}. Do not edit by hand.
-- Adds detailed attributes (finishing, pace, tackling...) to ${details.length} players' attrs.
-- Merges keys only: the six group attributes, prices and form are untouched.

update public.footballers f set attrs = f.attrs || v.detail
from (values
${details.join(',\n')}
) as v(id, detail)
where f.id = v.id;`);
  process.exit(0);
}

if (habitsOnly) {
  console.log(`-- Generated by scripts/import-fc-snapshot.ts --habits from ${file.split('/').pop()}. Do not edit by hand.
-- How good each player's weaker foot is (1..5) and his traits (src/lib/engine/traits.ts), read by the
-- match engine from spatial-0.19. The good foot is already in footballers.foot.

alter table public.footballers
  add column if not exists weak_foot smallint check (weak_foot between 1 and 5),
  add column if not exists traits text[] not null default '{}';

grant select (weak_foot, traits) on public.footballers to anon, authenticated;

update public.footballers f set weak_foot = v.weak_foot, traits = v.traits::text[]
from (values
${habits.join(',\n')}
) as v(id, weak_foot, traits)
where f.id = v.id;`);
  process.exit(0);
}

console.log(`-- Generated by scripts/import-fc-snapshot.ts from ${file.split('/').pop()}. Do not edit by hand.
-- Real draft pool: ${rows.length} players. Retires the placeholder GPT League and test players
-- (kept, inactive, so older games still resolve their picks).

alter table public.footballers
  add column if not exists overall smallint,
  add column if not exists position text,
  add column if not exists birth_date date,
  add column if not exists foot text;

grant select (overall, position, birth_date, foot) on public.footballers to anon, authenticated;

update public.footballers set active = false
where league in ('GPT League (placeholder ratings)', 'Test pool (fictional)');

insert into public.footballers
  (id, name, short_name, nation, club, league, roles, attrs, form, spells, price_m, overall, position, birth_date, foot, source_ids)
values
${rows.join(',\n')}
on conflict (id) do update set
  name = excluded.name, short_name = excluded.short_name, nation = excluded.nation, club = excluded.club,
  league = excluded.league, roles = excluded.roles, attrs = excluded.attrs, spells = excluded.spells,
  price_m = excluded.price_m, overall = excluded.overall, position = excluded.position,
  birth_date = excluded.birth_date, foot = excluded.foot, source_ids = excluded.source_ids,
  active = true, ratings_updated_at = now();

create index if not exists footballers_active_overall_idx on public.footballers (active, overall desc);`);
