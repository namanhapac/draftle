// Player data from API-Football (api-sports.io), Pro plan.
//
// Stages, each independent so one failing doesn't stop the rest:
//   1. season stats per league -> form (average rating vs position average)
//   2. last 5 match ratings per player -> recent form (blended into form)
//   3. Champions League / Europa / Conference stats -> 'europe' competition split
//   4. injuries for the next round of fixtures -> season_stats.out
//   5. transfer history -> spells, for chemistry between former teammates
//      (resumable: players already done are skipped)
// Players are matched to our pool by birth date + name, then remembered by
// their API-Football id (source_ids.apif).
import 'server-only';

const BASE = 'https://v3.football.api-sports.io';

/** Our league names (footballers.league) to API-Football league ids. */
export const LEAGUES: Record<string, number> = {
  'Premier League': 39,
  'LaLiga': 140,
  'Serie A': 135,
  'Bundesliga': 78,
  'Ligue 1': 61,
};
const EUROPE = [2, 3, 848]; // Champions League, Europa League, Conference League

export interface PoolRow { id: string; name: string; birth_date: string | null; league: string | null; source_ids: Record<string, unknown> | null }

export interface SeasonStats {
  season: number; league: string; apps: number; minutes: number; rating: number | null; goals: number; assists: number;
  recent?: number[]; // last match ratings, newest first
  out?: { type: string; reason: string } | null; // listed as missing/doubtful for the next fixture
  updated: string;
}
export interface Spell { team: string; from: number; to: number }
/** One player's update; missing fields are left unchanged in the database. */
export interface PlayerUpdate {
  id: string;
  form?: number;
  stats?: Partial<SeasonStats>;
  splits?: { europe: { delta: number; matches: number } };
  history?: Spell[];
  src?: Record<string, unknown>;
}

/** European season running on this date (Aug..Jul), e.g. 2026 for 2026-27. */
export function currentSeason(d = new Date()): number {
  return d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
}
const seasonOf = (date: string) => { const d = new Date(date); return d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; };
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const round = (v: number, dp: number) => Math.round(v * 10 ** dp) / 10 ** dp;

// ---------------------------------------------------------------- client

export class ApiFootball {
  requests = 0;
  private last = 0;
  private key: string;
  private pauseMs: number;
  constructor(key: string, pauseMs = 250) {
    this.key = key;
    this.pauseMs = pauseMs;
  }

  async get<T>(path: string, params: Record<string, string | number>): Promise<{ response: T[]; paging: { current: number; total: number } }> {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    for (let attempt = 0; ; attempt++) {
      const wait = this.last + this.pauseMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = Date.now();
      this.requests++;
      const res = await fetch(`${BASE}/${path}?${qs}`, { headers: { 'x-apisports-key': this.key }, cache: 'no-store' });
      if (res.status === 429 && attempt < 3) { await new Promise((r) => setTimeout(r, 30_000)); continue; }
      if (!res.ok) throw new Error(`API-Football ${res.status} on ${path}`);
      const body = await res.json();
      const errs = body.errors && typeof body.errors === 'object' ? Object.values(body.errors as Record<string, string>) : [];
      if (errs.length && attempt < 3 && errs.some((e) => /rate|too many/i.test(String(e)))) { await new Promise((r) => setTimeout(r, 30_000)); continue; }
      if (errs.length) throw new Error(`API-Football ${path}: ${errs.join('; ')}`);
      return body;
    }
  }

  async allPages<T>(path: string, params: Record<string, string | number>): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1, total = 1; page <= total; page++) {
      const body = await this.get<T>(path, { ...params, page });
      total = body.paging?.total ?? 1;
      out.push(...body.response);
    }
    return out;
  }
}

// ---------------------------------------------------------------- matching

interface ApiPerson { id: number; name: string; firstname?: string | null; lastname?: string | null; birth?: { date: string | null } }

export class Matcher {
  private byBirth = new Map<string, PoolRow[]>();
  private byApif = new Map<number, PoolRow>();
  constructor(pool: PoolRow[]) {
    for (const f of pool) {
      if (f.birth_date) {
        const list = this.byBirth.get(f.birth_date) ?? [];
        list.push(f);
        this.byBirth.set(f.birth_date, list);
      }
      const a = f.source_ids?.apif;
      if (typeof a === 'number') this.byApif.set(a, f);
    }
  }
  /** Pool player for an API person (birth date + name), remembered by API id. */
  match(p: ApiPerson, league?: string): PoolRow | undefined {
    const known = this.byApif.get(p.id);
    if (known || !p.birth?.date) return known;
    const cands = this.byBirth.get(p.birth.date) ?? [];
    const last = norm(p.lastname ?? '').split(' ').filter((w) => w.length > 2);
    const short = norm(p.name).split(' ').pop() ?? '';
    const hit = cands.filter((c) => {
      const n = norm(c.name);
      return last.some((w) => n.includes(w)) || (short.length > 2 && n.includes(short));
    });
    let f: PoolRow | undefined;
    if (hit.length === 1) f = hit[0];
    else if (!hit.length && cands.length === 1 && league && cands[0].league === league) f = cands[0];
    if (f) this.byApif.set(p.id, f);
    return f;
  }
  /** Pool player already linked to this API id (no name matching). */
  known(apif: number) { return this.byApif.get(apif); }
}

// ---------------------------------------------------------------- stage 1+2: form

interface ApiStat {
  league: { id: number };
  games: { appearences: number | null; minutes: number | null; position: string | null; rating: string | null };
  goals: { total: number | null; assists: number | null };
}
interface ApiPlayer { player: ApiPerson; statistics: ApiStat[] }

interface Agg { apps: number; minutes: number; ratingSum: number; ratingMin: number; goals: number; assists: number; position: string }

function aggregate(item: ApiPlayer, leagueIds: number[]): Agg {
  const s: Agg = { apps: 0, minutes: 0, ratingSum: 0, ratingMin: 0, goals: 0, assists: 0, position: '' };
  for (const st of item.statistics) {
    if (!leagueIds.includes(st.league.id)) continue;
    const min = st.games.minutes ?? 0;
    s.apps += st.games.appearences ?? 0;
    s.minutes += min;
    s.goals += st.goals.total ?? 0;
    s.assists += st.goals.assists ?? 0;
    s.position ||= st.games.position ?? '';
    const r = st.games.rating ? Number(st.games.rating) : NaN;
    if (Number.isFinite(r) && min > 0) { s.ratingSum += r * min; s.ratingMin += min; }
  }
  return s;
}

/** Last match ratings (newest first, up to 5) by API player id, from the league's recent fixtures. */
export async function recentRatings(api: ApiFootball, leagueId: number, season: number): Promise<Map<number, number[]>> {
  type Fx = { fixture: { id: number; date: string; status: { short: string } } };
  const fixtures = (await api.get<Fx>('fixtures', { league: leagueId, season, last: 50 })).response
    .filter((f) => ['FT', 'AET', 'PEN'].includes(f.fixture.status.short))
    .sort((a, b) => b.fixture.date.localeCompare(a.fixture.date));
  type Fp = { players: { player: { id: number }; statistics: { games: { minutes: number | null; rating: string | null } }[] }[] };
  const out = new Map<number, number[]>();
  for (const fx of fixtures) {
    const teams = (await api.get<Fp>('fixtures/players', { fixture: fx.fixture.id })).response;
    for (const t of teams) {
      for (const p of t.players) {
        const g = p.statistics[0]?.games;
        const r = g?.rating ? Number(g.rating) : NaN;
        if (!Number.isFinite(r) || (g?.minutes ?? 0) < 20) continue;
        const list = out.get(p.player.id) ?? [];
        if (list.length < 5) list.push(r); // fixtures are newest first
        out.set(p.player.id, list);
      }
    }
  }
  return out;
}

/** Season stats for one league -> form + stats updates for matched pool players. */
export async function leagueForm(api: ApiFootball, matcher: Matcher, league: string, season: number, recent: Map<number, number[]>): Promise<{ updates: PlayerUpdate[]; apiPlayers: number; domestic: Map<string, number> }> {
  const leagueId = LEAGUES[league];
  const items = await api.allPages<ApiPlayer>('players', { league: leagueId, season });
  const players = items.map((item) => ({ p: item.player, s: aggregate(item, [leagueId]) }));

  // position averages, weighted by minutes, from players with a real sample
  const groups = new Map<string, { w: number; sum: number; sq: number }>();
  for (const { s } of players) {
    if (s.ratingMin < 270) continue;
    const r = s.ratingSum / s.ratingMin;
    const g = groups.get(s.position) ?? { w: 0, sum: 0, sq: 0 };
    g.w += s.ratingMin; g.sum += r * s.ratingMin; g.sq += r * r * s.ratingMin;
    groups.set(s.position, g);
  }
  const stat = (pos: string) => {
    const g = groups.get(pos);
    if (!g || g.w === 0) return null;
    const mean = g.sum / g.w;
    return { mean, sd: Math.max(0.15, Math.sqrt(Math.max(0, g.sq / g.w - mean * mean))) };
  };

  const updates: PlayerUpdate[] = [];
  const domestic = new Map<string, number>();
  const now = new Date().toISOString();
  for (const { p, s } of players) {
    const f = matcher.match(p, league);
    if (!f) continue;
    const rating = s.ratingMin ? s.ratingSum / s.ratingMin : null;
    if (rating !== null) domestic.set(f.id, rating);
    const rec = recent.get(p.id) ?? [];
    const g = stat(s.position);
    let form = 0;
    if (g) {
      // season: how far above his position's average, shrunk for few minutes;
      // recent: same for his last matches, shrunk for few matches. Recent counts more.
      const zs = rating === null ? 0 : ((rating - g.mean) / g.sd) * (s.ratingMin / (s.ratingMin + 540));
      const zr = rec.length ? ((rec.reduce((a, b) => a + b, 0) / rec.length - g.mean) / g.sd) * (rec.length / (rec.length + 2)) : null;
      form = 1.6 * (zr === null ? zs : 0.4 * zs + 0.6 * zr);
    }
    updates.push({
      id: f.id,
      form: Math.max(-3, Math.min(3, round(form, 1))),
      src: { apif: p.id },
      stats: {
        season, league, apps: s.apps, minutes: s.minutes, rating: rating === null ? null : round(rating, 2),
        goals: s.goals, assists: s.assists, recent: rec.map((r) => round(r, 1)), out: null, updated: now,
      },
    });
  }
  return { updates, apiPlayers: players.length, domestic };
}

// ---------------------------------------------------------------- stage 3: Europe split

/** Europe split: rating in European competitions minus his domestic rating, this season and last. */
export async function europeSplits(api: ApiFootball, matcher: Matcher, season: number, domestic: Map<string, number>): Promise<PlayerUpdate[]> {
  const euro = new Map<string, { sum: number; min: number; apps: number }>();
  for (const s of [season, season - 1]) {
    for (const lid of EUROPE) {
      const items = await api.allPages<ApiPlayer>('players', { league: lid, season: s });
      for (const item of items) {
        const f = matcher.match(item.player);
        if (!f) continue;
        const a = aggregate(item, [lid]);
        if (!a.ratingMin) continue;
        const e = euro.get(f.id) ?? { sum: 0, min: 0, apps: 0 };
        e.sum += a.ratingSum; e.min += a.ratingMin; e.apps += a.apps;
        euro.set(f.id, e);
      }
    }
  }
  const out: PlayerUpdate[] = [];
  for (const [id, e] of euro) {
    const dom = domestic.get(id);
    if (dom === undefined || e.apps < 2) continue;
    out.push({ id, splits: { europe: { delta: round(e.sum / e.min - dom, 2), matches: e.apps } } });
  }
  return out;
}

// ---------------------------------------------------------------- stage 4: injuries

/** Players listed missing or doubtful for each league's next fixtures, by pool id. */
export async function nextInjuries(api: ApiFootball, matcher: Matcher, season: number): Promise<Map<string, { type: string; reason: string }>> {
  type Fx = { fixture: { id: number } };
  type Inj = { player: { id: number; name: string; type: string; reason: string } };
  const out = new Map<string, { type: string; reason: string }>();
  for (const lid of Object.values(LEAGUES)) {
    const next = (await api.get<Fx>('fixtures', { league: lid, season, next: 10 })).response;
    for (const fx of next) {
      const list = (await api.get<Inj>('injuries', { fixture: fx.fixture.id })).response;
      for (const i of list) {
        const f = matcher.known(i.player.id);
        if (f && !out.has(f.id)) out.set(f.id, { type: i.player.type, reason: i.player.reason });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- stage 5: transfer history

/** Past club spells from a player's transfers, as 'AF:<team id>' (current season excluded: the snapshot has it). */
export async function transferHistory(api: ApiFootball, apif: number, season: number): Promise<Spell[]> {
  type Tr = { transfers: { date: string | null; teams: { in: { id: number | null }; out: { id: number | null } } }[] };
  const body = await api.get<Tr>('transfers', { player: apif });
  const moves = (body.response[0]?.transfers ?? [])
    .filter((t) => t.date && t.teams.in.id)
    .sort((a, b) => a.date!.localeCompare(b.date!));
  const spells: Spell[] = [];
  for (let i = 0; i < moves.length; i++) {
    const from = seasonOf(moves[i].date!);
    // he was there until the season before his next move (a January move counts that season)
    const next = moves[i + 1]?.date;
    const to = Math.min(season - 1, next ? seasonOf(new Date(Date.parse(next) - 45 * 864e5).toISOString()) : season - 1);
    if (to >= from) spells.push({ team: `AF:${moves[i].teams.in.id}`, from, to });
  }
  // the club he left in his first recorded move, for the season before it
  const first = moves[0];
  if (first?.teams.out.id) { const y = seasonOf(first.date!) - 1; if (y < season) spells.unshift({ team: `AF:${first.teams.out.id}`, from: y, to: y }); }
  return spells;
}
