// Signed-in home: your past games, stats and trophies from the rows in Supabase. What is still going on comes from next-steps.ts.
import type { ResultCard } from '@/lib/first/card';
import type { DailyRow } from '@/lib/first/daily';
import { asLook, shortName, type Look } from '@/lib/kit';
import { tableFor, type Club as RoomClub, type Fixture as RoomFixture } from './[id]/types';

export interface HGame { id: string; name: string; mode: 'league' | 'tournament' | 'quick'; status: 'lobby' | 'drafting' | 'in_season' | 'finished' | 'cancelled'; lobby_code: string; max_players: number; squad_size: number; pick_no: number; pick_deadline: string | null; created_at: string; started_at: string | null; rematch_id?: string | null }
export interface HClub { id: string; game_id: string; name: string; short_code: string; owner_id: string | null; is_bot: boolean; manager_name: string | null; manager_look: unknown; draft_position: number | null; primary_color: string; secondary_color: string; club_look?: unknown; formation: string; mentality: string; tactics: Record<string, string> | null; created_at: string }
export interface HFixture { id: string; game_id: string; matchday: number; home_club_id: string; away_club_id: string; status: string; home_score: number | null; away_score: number | null; stage: 'league' | 'group' | 'semi' | 'final'; group_label: string | null; home_pens: number | null; away_pens: number | null; winner_club_id: string | null; played_at: string | null }
/** A played match: team stats, and the shape and plan each side kicked off with (from the stored team sheets). */
export interface HMatch {
  fixture_id: string; stats: { possession: number; xg: number }[];
  hf?: string | null; af?: string | null; hm?: string | null; am?: string | null; ht?: Record<string, string> | null; at?: Record<string, string> | null;
}
export interface HProfile { id: string; display_name: string; manager_look: unknown }

/** A friend's match against one of your saved teams (my_dares). */
export interface HDare { code: string; card: ResultCard }

export interface Mgr { name: string; look: Look | null }
/** A game that is over. */
export interface Past {
  gameId: string; game: string; mode: HGame['mode']; club: HClub; managers: Mgr[];
  /** Played head to head: both clubs and the score, and its match to watch again. */
  home?: string; away?: string; score?: string; matchId?: string;
  /** A season: where you ended. */
  place?: string;
  result: string; date: string; sort: number;
}
/** Something another manager started for you: a rematch waiting, or a friend's match against your saved team. */
export interface Offer {
  href: string; tag: 'rematch' | 'dare'; title: string; sub: string; cta: string;
  /** The finished game whose rematch this is. */
  again?: string;
  look?: Look | null; club?: ResultCard['clubs'][0]; code?: string;
}
export interface Stats { played: number; won: number; titles: number; formation: string; tactic: string; possession: number | null; xg: number | null; xga: number | null }
/** Today's draft (UTC day), and your place once you have played it. */
export interface HDaily { day: string; played: { place: string; players: number } | null }
export interface HomeModel { daily: HDaily; history: Past[]; rematch: Offer | null; dare: Offer | null; stats: Stats; trophies: { game: string }[] }

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '');
const dayOrToday = (iso: string | null) => (iso && new Date(iso).toDateString() === new Date().toDateString() ? 'Today' : day(iso));
const ord = (n: number) => n + (n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th');
const mostCommon = (xs: string[]) => {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
};

export function tacticName(c: Pick<HClub, 'mentality' | 'tactics'>): string {
  const t = c.tactics ?? {};
  if (t.pressing === 'high') return 'High press';
  if (t.pressing === 'low' && t.line === 'deep') return 'Low block';
  if (t.tempo === 'fast') return 'Fast tempo';
  if (t.tempo === 'slow') return 'Patient';
  if (t.width === 'wide') return 'Wide play';
  return c.mentality === 'attacking' ? 'Attacking' : c.mentality === 'defensive' ? 'Defensive' : 'Balanced';
}

export function buildHome(userId: string, mine: HClub[], games: HGame[], clubs: HClub[], fixtures: HFixture[], matches: HMatch[], profiles: HProfile[], dares: HDare[], today: string, table: DailyRow[], again: string[] = []): HomeModel {
  const prof = new Map(profiles.map((p) => [p.id, p]));
  const gameById = new Map(games.map((g) => [g.id, g]));
  const mgr = (c: HClub): Mgr => c.is_bot || !c.owner_id
    ? { name: c.manager_name ?? 'Bot', look: asLook(c.manager_look) }
    : { name: shortName(prof.get(c.owner_id)?.display_name ?? 'Manager'), look: asLook(prof.get(c.owner_id)?.manager_look) };
  const statsBy = new Map(matches.map((m) => [m.fixture_id, m.stats]));
  const matchBy = new Map(matches.map((m) => [m.fixture_id, m]));

  const history: Past[] = [];
  let rematch: Offer | null = null;
  let played = 0, won = 0;
  const poss: number[] = [], xg: number[] = [], xga: number[] = [];
  const shapes: string[] = [], plans: string[] = [];
  const trophies: { game: string }[] = [];

  for (const me of mine) {
    const g = gameById.get(me.game_id);
    if (!g) continue;
    const inGame = clubs.filter((c) => c.game_id === g.id).sort((a, b) => (a.draft_position ?? 99) - (b.draft_position ?? 99) || a.created_at.localeCompare(b.created_at));
    const fx = fixtures.filter((f) => f.game_id === g.id);
    const mineFx = fx.filter((f) => f.home_club_id === me.id || f.away_club_id === me.id);
    const name = (id: string) => inGame.find((c) => c.id === id)?.name ?? '?';

    for (const f of mineFx) {
      if (f.status !== 'played') continue;
      played++;
      const home = f.home_club_id === me.id;
      const gf = (home ? f.home_score : f.away_score) ?? 0, ga = (home ? f.away_score : f.home_score) ?? 0;
      if (gf > ga || f.winner_club_id === me.id) won++;
      const mt = matchBy.get(f.id);
      const shape = home ? mt?.hf : mt?.af;
      if (shape) {
        shapes.push(shape);
        plans.push(tacticName({ mentality: (home ? mt?.hm : mt?.am) ?? 'balanced', tactics: (home ? mt?.ht : mt?.at) ?? null }));
      }
      const s = statsBy.get(f.id);
      if (s?.[0] && s[1]) {
        poss.push(s[home ? 0 : 1].possession); xg.push(s[home ? 0 : 1].xg); xga.push(s[home ? 1 : 0].xg);
      }
    }

    // position
    let pos = '–';
    let champion = false;
    if (g.status === 'in_season' || g.status === 'finished') {
      const final = fx.find((f) => f.stage === 'final');
      if (g.mode === 'tournament') {
        if (final?.winner_club_id) { champion = final.winner_club_id === me.id; pos = champion ? '1st' : final.home_club_id === me.id || final.away_club_id === me.id ? '2nd' : 'SF'; }
        else if (fx.some((f) => f.stage === 'semi' && (f.home_club_id === me.id || f.away_club_id === me.id))) pos = 'SF';
        else {
          const grp = mineFx.find((f) => f.stage === 'group')?.group_label ?? null;
          const members = inGame.filter((c) => fx.some((f) => f.group_label === grp && (f.home_club_id === c.id || f.away_club_id === c.id)));
          const t = tableFor(members as unknown as RoomClub[], fx as unknown as RoomFixture[], grp);
          pos = `${grp ?? ''}${t.findIndex((r) => r.club.id === me.id) + 1}`;
        }
      } else {
        const t = tableFor(inGame as unknown as RoomClub[], fx as unknown as RoomFixture[], null);
        const i = t.findIndex((r) => r.club.id === me.id);
        pos = i >= 0 ? ord(i + 1) : '–';
        champion = g.status === 'finished' && i === 0;
        // a quick game that ends level has no winner
        if (g.mode === 'quick' && g.status === 'finished' && t[0] && t[1] && t[0].pts === t[1].pts) { champion = false; pos = 'Draw'; }
      }
      if (g.status === 'finished' && champion) trophies.push({ game: g.name });
    }

    const over = g.status === 'finished' || g.status === 'cancelled';
    const last = [...mineFx].sort((a, b) => (b.played_at ?? '').localeCompare(a.played_at ?? '') || b.matchday - a.matchday)[0];
    const at = last?.played_at ?? g.started_at ?? g.created_at;
    if (over) {
      const duel = g.mode === 'quick' && last;
      const mineScore = duel ? (last.home_club_id === me.id ? last.home_score : last.away_score) ?? 0 : 0;
      const theirs = duel ? (last.home_club_id === me.id ? last.away_score : last.home_score) ?? 0 : 0;
      const cancelled = g.status === 'cancelled';
      history.push({
        gameId: g.id, game: g.name, mode: g.mode, club: me, managers: inGame.map(mgr), date: dayOrToday(at), sort: Date.parse(at),
        ...(duel ? { home: name(last.home_club_id), away: name(last.away_club_id), score: cancelled ? undefined : `${last.home_score} – ${last.away_score}`, matchId: cancelled ? undefined : last.id } : { place: champion ? 'Champions' : pos === 'SF' ? 'Semi-finals' : /^\d/.test(pos) ? `${pos} place` : me.name }),
        result: cancelled ? 'Cancelled' : duel ? (mineScore > theirs || last.winner_club_id === me.id ? 'Won' : mineScore < theirs || last.winner_club_id ? 'Lost' : 'Drew') : pos === 'SF' || /^\d/.test(pos) ? pos : 'Finished',
      });
      // another manager is waiting in the lobby of the next one
      const them = inGame.find((c) => c.id !== me.id);
      if (!rematch && them && again.includes(g.id) && Date.now() - Date.parse(at) < 2 * 86400_000) {
        rematch = { again: g.id, href: `/games/${g.id}`, tag: 'rematch', title: g.mode === 'quick' ? `${mgr(them).name} wants a rematch` : 'The next one is waiting for you', sub: g.name, cta: g.mode === 'quick' ? 'Accept rematch' : 'Join the next one', look: mgr(them).look };
      }
    }
  }

  let dare: Offer | null = null;
  if (dares[0]) {
    const { code, card } = dares[0];
    const [them, you] = card.clubs, [a, b] = card.score;
    dare = {
      href: `/r/${code}`, tag: 'dare', code, club: them, sub: you.name, cta: 'Take them on',
      title: a > b ? `${them.name} beat you ${a}-${b}` : a < b ? `You beat ${them.name} ${b}-${a}` : `${them.name} drew ${a}-${b} with you`,
    };
  }

  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const active = mine.filter((c) => gameById.get(c.game_id)?.status !== 'lobby');
  const stats: Stats = {
    played, won, titles: trophies.length,
    // what you actually played with, match by match; before your first match, your clubs' current setup
    formation: mostCommon(shapes) ?? mostCommon(active.map((c) => c.formation)) ?? '4-3-3',
    tactic: mostCommon(plans) ?? mostCommon(active.map(tacticName)) ?? 'Balanced',
    possession: avg(poss), xg: avg(xg), xga: avg(xga),
  };
  history.sort((a, b) => b.sort - a.sort);
  const mineToday = table.find((r) => r.me);
  return { history, rematch, dare, stats, trophies, daily: { day: today, played: mineToday ? { place: ord(mineToday.place), players: mineToday.players } : null } };
}
