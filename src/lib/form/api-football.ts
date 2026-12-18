// Live form from API-Football (api-sports.io) season player stats.
//
// For one league it pages through /players for the current season, matches
// each player to our pool (birth date + name), and turns the average match
// rating into form (-3..+3): how far above or below the league average for
// his position he is rating, shrunk toward 0 when he has played few minutes.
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

export interface PoolRow { id: string; name: string; birth_date: string | null; league: string | null; source_ids: Record<string, unknown> | null }
export interface FormRow { id: string; form: number; stats: SeasonStats; apif: number }
export interface SeasonStats { season: number; league: string; apps: number; minutes: number; rating: number | null; goals: number; assists: number; updated: string }

interface ApiStat {
  league: { id: number };
  games: { appearences: number | null; minutes: number | null; position: string | null; rating: string | null };
  goals: { total: number | null; assists: number | null };
}
interface ApiPlayer { player: { id: number; name: string; firstname: string | null; lastname: string | null; birth: { date: string | null } }; statistics: ApiStat[] }
interface ApiPage { errors: unknown; paging: { current: number; total: number }; response: ApiPlayer[] }

/** European season that is running on this date (Aug..Jul), e.g. 2026 for 2026-27. */
export function currentSeason(d = new Date()): number {
  return d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;
}

const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

async function getPage(key: string, leagueId: number, season: number, page: number): Promise<ApiPage> {
  const url = `${BASE}/players?league=${leagueId}&season=${season}&page=${page}`;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, { headers: { 'x-apisports-key': key }, cache: 'no-store' });
    if (!res.ok) throw new Error(`API-Football ${res.status} on page ${page}`);
    const body = (await res.json()) as ApiPage;
    const errs = body.errors && typeof body.errors === 'object' ? Object.values(body.errors as Record<string, string>) : [];
    // per-minute limit: wait and retry; anything else (bad key, daily quota) stops the run
    if (errs.length && attempt < 3 && errs.some((e) => /rate|too many/i.test(String(e)))) {
      await new Promise((r) => setTimeout(r, 61_000));
      continue;
    }
    if (errs.length) throw new Error(`API-Football: ${errs.join('; ')}`);
    return body;
  }
}

/** Fetch one league's season stats and compute form for the pool players in it. */
export async function leagueForm(opts: { key: string; league: string; season: number; pool: PoolRow[]; pauseMs: number }): Promise<{ rows: FormRow[]; fetched: number; requests: number }> {
  const leagueId = LEAGUES[opts.league];
  const players: { p: ApiPlayer['player']; s: { apps: number; minutes: number; ratingSum: number; ratingMin: number; goals: number; assists: number; position: string } }[] = [];
  let page = 1;
  let total = 1;
  let requests = 0;
  do {
    if (requests) await new Promise((r) => setTimeout(r, opts.pauseMs));
    const body = await getPage(opts.key, leagueId, opts.season, page);
    requests++;
    total = body.paging.total;
    for (const item of body.response) {
      // a player can have several entries (cups, a mid-season move): keep this league only
      const s = { apps: 0, minutes: 0, ratingSum: 0, ratingMin: 0, goals: 0, assists: 0, position: '' };
      for (const st of item.statistics) {
        if (st.league.id !== leagueId) continue;
        const min = st.games.minutes ?? 0;
        s.apps += st.games.appearences ?? 0;
        s.minutes += min;
        s.goals += st.goals.total ?? 0;
        s.assists += st.goals.assists ?? 0;
        s.position ||= st.games.position ?? '';
        const r = st.games.rating ? Number(st.games.rating) : NaN;
        if (Number.isFinite(r) && min > 0) {
          s.ratingSum += r * min;
          s.ratingMin += min;
        }
      }
      players.push({ p: item.player, s });
    }
    page++;
  } while (page <= total);

  // position averages, weighted by minutes, from players with a real sample
  const groups = new Map<string, { w: number; sum: number; sq: number }>();
  for (const { s } of players) {
    if (s.ratingMin < 270) continue;
    const r = s.ratingSum / s.ratingMin;
    const g = groups.get(s.position) ?? { w: 0, sum: 0, sq: 0 };
    g.w += s.ratingMin;
    g.sum += r * s.ratingMin;
    g.sq += r * r * s.ratingMin;
    groups.set(s.position, g);
  }
  const stat = (pos: string) => {
    const g = groups.get(pos);
    if (!g || g.w === 0) return null;
    const mean = g.sum / g.w;
    return { mean, sd: Math.max(0.15, Math.sqrt(Math.max(0, g.sq / g.w - mean * mean))) };
  };

  // match to our pool: same birth date, and the API's last name appears in our name
  const byBirth = new Map<string, PoolRow[]>();
  for (const f of opts.pool) {
    if (!f.birth_date) continue;
    const list = byBirth.get(f.birth_date) ?? [];
    list.push(f);
    byBirth.set(f.birth_date, list);
  }
  const byApif = new Map<number, PoolRow>();
  for (const f of opts.pool) if (typeof f.source_ids?.apif === 'number') byApif.set(f.source_ids.apif as number, f);

  const out: FormRow[] = [];
  const used = new Set<string>();
  const now = new Date().toISOString();
  for (const { p, s } of players) {
    let f = byApif.get(p.id);
    if (!f && p.birth.date) {
      const cands = byBirth.get(p.birth.date) ?? [];
      const last = norm(p.lastname ?? '').split(' ').filter((w) => w.length > 2);
      const short = norm(p.name).split(' ').pop() ?? '';
      const hit = cands.filter((c) => {
        const n = norm(c.name);
        return last.some((w) => n.includes(w)) || (short.length > 2 && n.includes(short));
      });
      if (hit.length === 1) f = hit[0];
      else if (!hit.length && cands.length === 1 && cands[0].league === opts.league) f = cands[0];
    }
    if (!f || used.has(f.id)) continue;
    used.add(f.id);

    const rating = s.ratingMin ? s.ratingSum / s.ratingMin : null;
    const g = stat(s.position);
    let form = 0;
    if (rating !== null && g) {
      const z = (rating - g.mean) / g.sd;
      form = 1.6 * z * (s.ratingMin / (s.ratingMin + 540));
    }
    out.push({
      id: f.id,
      form: Math.max(-3, Math.min(3, Math.round(form * 10) / 10)),
      apif: p.id,
      stats: { season: opts.season, league: opts.league, apps: s.apps, minutes: s.minutes, rating: rating === null ? null : Math.round(rating * 100) / 100, goals: s.goals, assists: s.assists, updated: now },
    });
  }
  return { rows: out, fetched: players.length, requests };
}
