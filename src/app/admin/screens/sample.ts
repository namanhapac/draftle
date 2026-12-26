// Sample games for the staff screen viewer. Everything here lives in the
// browser: real footballers from the pool, made-up clubs, managers and results.
import { BOT_LOOKS, lookOf, DEFAULT_PICKS, type Look } from '@/lib/kit';
import { lineOf } from '@/components/ui';
import { normalizeLineup } from '../../games/[id]/LineupEditor';
import { snake, type Club, type Fixture, type Footballer, type Game, type LiveLite, type Manager, type Pick, type SquadPlayer } from '../../games/[id]/types';
import type { DemoRoom, MatchLines } from '../../games/[id]/GameRoom';
import type { Opts } from './screens';

export interface Me { id: string; name: string; look: Look | null; club?: Partial<Club> | null }

const NAMES: [string, string, string, string][] = [
  ['Harbour Town', 'HAR', '#C42E24', '#F6EEDC'], ['Robo Rovers', 'ROB', '#1D3557', '#F6EEDC'], ['Circuit City', 'CIR', '#13563B', '#E9A426'],
  ['Byte United', 'BYT', '#E9A426', '#22201C'], ['Pixel Athletic', 'PIX', '#6B3FA0', '#F6EEDC'], ['Kernel Town', 'KER', '#22201C', '#E9A426'],
  ['Data Dynamo', 'DAT', '#2B7A9B', '#F6EEDC'], ['Static FC', 'STA', '#8A2D3B', '#EADCBE'],
];
const PEOPLE = ['Linh', 'Marco', 'Sofia', 'Kenji', 'Amara', 'Tomas', 'Priya'];
const PEOPLE_LOOKS: Look[] = [
  lookOf({ ...DEFAULT_PICKS, skin: 1, hair: 'long', hc: 0, outfit: 'jumper', oc: 3, bg: 2 }),
  lookOf({ ...DEFAULT_PICKS, skin: 3, hair: 'curly', hc: 1, beard: 'stub', outfit: 'coat', oc: 1, bg: 4 }),
  lookOf({ ...DEFAULT_PICKS, skin: 0, hair: 'slick', hc: 3, outfit: 'suit', oc: 2, extra: 'glasses', bg: 1 }),
  lookOf({ ...DEFAULT_PICKS, skin: 2, hair: 'crop', hc: 0, outfit: 'track', oc: 4, bg: 5 }),
  lookOf({ ...DEFAULT_PICKS, skin: 5, hair: 'buzz', hc: 0, beard: 'full', outfit: 'polo', oc: 0, bg: 3 }),
  lookOf({ ...DEFAULT_PICKS, skin: 4, hair: 'side', hc: 2, outfit: 'puffer', oc: 2, hat: 'beanie', bg: 6 }),
  lookOf({ ...DEFAULT_PICKS, skin: 1, hair: 'short', hc: 4, beard: 'tache', outfit: 'suit', oc: 5, bg: 0 }),
];

/** Same numbers every time for the same seed. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const iso = (ms: number) => new Date(ms).toISOString();
export const toSquad = (f: Footballer): SquadPlayer => ({ id: f.id, name: f.name, short_name: f.short_name, nation: f.nation, roles: f.roles, attrs: f.attrs!, overall: f.overall, kit_number: null });

/** Snake draft from the pool, keeping each squad's shape (GK, DEF, MID, FWD). */
function draft(clubs: Club[], pool: Footballer[], squad: number, budget: number, upTo: number, seed: number): Pick[] {
  const r = rng(seed);
  const n = clubs.length;
  const gk = squad >= 16 ? 2 : 1, fwd = Math.round(squad * 0.22), def = Math.round((squad - gk - fwd) / 2);
  const need = { GK: gk, DEF: def, MID: squad - gk - fwd - def, FWD: fwd };
  const have = clubs.map(() => ({ GK: 0, DEF: 0, MID: 0, FWD: 0 }));
  const taken = new Set<string>();
  const byPos = new Map(clubs.map((c) => [c.draft_position, c]));
  const sorted = [...pool].filter((f) => f.attrs).sort((a, b) => b.price_m - a.price_m);
  const left = clubs.map(() => budget);
  const cheapest = Math.min(...sorted.map((f) => f.price_m));
  const picks: Pick[] = [];
  for (let p = 0; p < Math.min(upTo, n * squad); p++) {
    const club = byPos.get(snake(p, n))!;
    const ci = clubs.indexOf(club);
    const slotsAfter = squad - Object.values(have[ci]).reduce((x, y) => x + y, 0) - 1;
    // keep enough for the slots still to fill, and spread the money: aim near an even share
    const cap = left[ci] - slotsAfter * cheapest;
    const share = left[ci] / (slotsAfter + 1);
    const open = sorted.filter((f) => !taken.has(f.id) && f.price_m <= cap && have[ci][lineOf(f.roles[0] ?? '')] < need[lineOf(f.roles[0] ?? '')]);
    const near = open.filter((f) => f.price_m <= share * (1.4 + r() * 1.6));
    const list = near.length ? near : open;
    const f = list[Math.min(list.length - 1, Math.floor(r() * Math.min(5, list.length)))];
    if (!f) break;
    taken.add(f.id);
    left[ci] -= f.price_m;
    have[ci][lineOf(f.roles[0] ?? '')]++;
    picks.push({ id: p + 1, club_id: club.id, footballer_id: f.id, pick_no: p, price_m: f.price_m, auto: club.is_bot });
  }
  return picks;
}

/** Round robin (circle method); returns rounds of [home, away] index pairs. */
function roundRobin(ids: string[]): [string, string][][] {
  const list = ids.length % 2 ? [...ids, ''] : [...ids];
  const rounds: [string, string][][] = [];
  for (let r = 0; r < list.length - 1; r++) {
    const round: [string, string][] = [];
    for (let i = 0; i < list.length / 2; i++) {
      const a = list[i], b = list[list.length - 1 - i];
      if (a && b) round.push(r % 2 ? [b, a] : [a, b]);
    }
    rounds.push(round);
    list.splice(1, 0, list.pop()!);
  }
  return rounds;
}

function fixturesFor(game: Game, clubs: Club[]): Fixture[] {
  const ids = clubs.map((c) => c.id);
  const out: Fixture[] = [];
  const add = (matchday: number, h: string, a: string, stage: Fixture['stage'], group: string | null = null) =>
    out.push({ id: `demo-f-${out.length + 1}`, matchday, home_club_id: h, away_club_id: a, status: 'scheduled', home_score: null, away_score: null, stage, group_label: group, home_pens: null, away_pens: null, winner_club_id: null });
  if (game.mode === 'quick') { add(1, ids[0], ids[1], 'league'); return out; }
  if (game.mode === 'league') {
    const rounds = roundRobin(ids);
    rounds.forEach((r, i) => r.forEach(([h, a]) => add(i + 1, h, a, 'league')));
    rounds.forEach((r, i) => r.forEach(([h, a]) => add(rounds.length + i + 1, a, h, 'league')));
    return out;
  }
  const groups = ids.length <= 5 ? [ids] : [ids.filter((_, i) => i % 2 === 0), ids.filter((_, i) => i % 2 === 1)];
  groups.forEach((g, gi) => roundRobin(g).forEach((r, i) => r.forEach(([h, a]) => add(i + 1, h, a, 'group', 'AB'[gi]))));
  return out;
}

function play(f: Fixture, r: () => number) {
  const goals = () => [0, 0, 1, 1, 1, 2, 2, 3, 4][Math.floor(r() * 9)];
  f.status = 'played';
  f.home_score = goals(); f.away_score = goals();
  if (f.stage === 'semi' || f.stage === 'final') {
    if (f.home_score === f.away_score) { f.home_pens = 4; f.away_pens = r() < 0.5 ? 3 : 5; }
  }
  const hw = f.home_score > f.away_score || (f.home_pens ?? 0) > (f.away_pens ?? 0);
  f.winner_club_id = f.home_score === f.away_score && f.home_pens == null ? null : hw ? f.home_club_id : f.away_club_id;
}

/** Semis and final once the groups are done (tournament), from the tables so far. */
function knockouts(fixtures: Fixture[], clubs: Club[], r: () => number, playSemis: boolean, playFinal: boolean) {
  const pts = new Map(clubs.map((c) => [c.id, 0]));
  for (const f of fixtures) {
    if (f.status !== 'played') continue;
    const [h, a] = [f.home_score!, f.away_score!];
    pts.set(f.home_club_id, pts.get(f.home_club_id)! + (h > a ? 3 : h === a ? 1 : 0));
    pts.set(f.away_club_id, pts.get(f.away_club_id)! + (a > h ? 3 : h === a ? 1 : 0));
  }
  const rank = (list: string[]) => [...list].sort((a, b) => pts.get(b)! - pts.get(a)!);
  const groups = [...new Set(fixtures.map((f) => f.group_label).filter(Boolean))] as string[];
  const inGroup = (g: string) => clubs.map((c) => c.id).filter((id) => fixtures.some((f) => f.group_label === g && (f.home_club_id === id || f.away_club_id === id)));
  const pairs: [string, string][] = groups.length === 2
    ? (() => { const [a, b] = groups.map((g) => rank(inGroup(g))); return [[a[0], b[1]], [b[0], a[1]]]; })()
    : (() => { const t = rank(inGroup(groups[0])); return [[t[0], t[3]], [t[1], t[2]]]; })();
  const md = Math.max(...fixtures.map((f) => f.matchday)) + 1;
  const semis = pairs.map(([h, a], i): Fixture => ({ id: `demo-semi-${i}`, matchday: md, home_club_id: h, away_club_id: a, status: 'scheduled', home_score: null, away_score: null, stage: 'semi', group_label: null, home_pens: null, away_pens: null, winner_club_id: null }));
  fixtures.push(...semis);
  if (!playSemis) return;
  semis.forEach((f) => play(f, r));
  const fin: Fixture = { id: 'demo-final', matchday: md + 1, home_club_id: semis[0].winner_club_id!, away_club_id: semis[1].winner_club_id!, status: 'scheduled', home_score: null, away_score: null, stage: 'final', group_label: null, home_pens: null, away_pens: null, winner_club_id: null };
  fixtures.push(fin);
  if (playFinal) play(fin, r);
}

/** Player lines for every played fixture, so tables and stat cards fill up. */
function linesFor(fixtures: Fixture[], clubs: Club[], byId: Map<string, Footballer>, r: () => number): MatchLines[] {
  const club = new Map(clubs.map((c) => [c.id, c]));
  return fixtures.filter((f) => f.status === 'played').map((f) => {
    const lines: MatchLines['player_lines'] = [];
    ([f.home_club_id, f.away_club_id] as const).forEach((cid, team) => {
      const xi = (club.get(cid)?.starting_xi ?? []).map((id) => byId.get(id)).filter(Boolean) as Footballer[];
      const att = xi.filter((p) => ['FWD', 'MID'].includes(lineOf(p.roles[0] ?? '')));
      const goals = (team === 0 ? f.home_score : f.away_score) ?? 0;
      const g = new Map<string, number>(), a = new Map<string, number>();
      for (let i = 0; i < goals && att.length; i++) {
        const s = att[Math.floor(r() * att.length)];
        g.set(s.id, (g.get(s.id) ?? 0) + 1);
        const h = att[Math.floor(r() * att.length)];
        if (h !== s) a.set(h.id, (a.get(h.id) ?? 0) + 1);
      }
      for (const p of xi) {
        const goalsP = g.get(p.id) ?? 0;
        lines.push({ id: p.id, name: p.short_name || p.name, team: team as 0 | 1, minutes: 90, goals: goalsP, assists: a.get(p.id) ?? 0,
          shots: goalsP + Math.floor(r() * 3), xg: Math.round((goalsP * 0.4 + r() * 0.5) * 100) / 100, rating: Math.round((6 + r() * 2 + goalsP * 0.5) * 10) / 10 });
      }
    });
    return { fixture_id: f.id, player_lines: lines };
  });
}

export function buildRoom(o: Opts, pool: Footballer[], me: Me): DemoRoom {
  const r = rng(o.n * 101 + o.bots * 7 + o.mode.length);
  const quick = o.mode === 'quick';
  const now = Date.now();
  const inGame = o.you !== 'watch';
  const humans = o.n - o.bots;
  const other = (i: number) => `demo-user-${i}`;

  const clubs: Club[] = Array.from({ length: o.n }, (_, i) => {
    const mine = inGame && i === 0;
    const bot = i >= humans;
    const [name, code, c1, c2] = NAMES[i];
    const base: Club = {
      id: `demo-club-${i}`, name, short_code: code, owner_id: mine ? me.id : bot ? null : other(i), draft_position: i, budget_left_m: 0,
      is_bot: bot, manager_name: bot ? `Bot ${i - humans + 1}` : null, manager_look: bot ? BOT_LOOKS[(i - humans) % BOT_LOOKS.length] : null,
      philosophy: ['fiery', 'cool', 'motivator', 'showman', 'oldschool', 'gambler'][i % 6], primary_color: c1, secondary_color: c2, club_look: null,
      nickname: null, founded: null, home_ground: null, formation: '4-3-3', starting_xi: [], bench: [], mentality: 'balanced', tactics: null, xi_roles: null,
    };
    if (mine && me.club) {
      const { name: n2, short_code, primary_color, secondary_color, club_look, nickname, founded, home_ground } = me.club;
      Object.assign(base, Object.fromEntries(Object.entries({ name: n2, short_code, primary_color, secondary_color, club_look, nickname, founded, home_ground }).filter(([, v]) => v != null)));
    }
    return base;
  });
  const managers = new Map<string, Manager>(clubs.map((c, i): [string, Manager] => {
    if (c.is_bot) return [c.id, { name: c.manager_name!, look: c.manager_look as Look, bot: true }];
    if (c.owner_id === me.id) return [c.id, { name: me.name, look: me.look, bot: false }];
    return [c.id, { name: PEOPLE[i % PEOPLE.length], look: PEOPLE_LOOKS[i % PEOPLE_LOOKS.length], bot: false }];
  }));
  const hostIdx = o.you === 'host' ? 0 : clubs.findIndex((c, i) => i > 0 && !c.is_bot);
  const host = clubs[hostIdx >= 0 ? hostIdx : 0];

  const squad = quick ? 14 : 18;
  const budget = quick ? 300 : 400;
  const game: Game = {
    id: 'demo-game', name: 'Sample game', mode: o.mode, status: 'in_season', host_id: host.owner_id ?? me.id, lobby_code: 'K7QX',
    min_players: quick ? 2 : 4, max_players: o.n, squad_size: squad, budget_m: budget, draft_type: 'snake', pick_seconds: quick ? 30 : 45,
    pick_no: o.n * squad, pick_deadline: null, is_public: true, region: null, legs: quick ? 1 : 2, knockout: 'semis', fill_bots: false, bot_level: 'normal', team_talks: true,
  };
  const myClub = inGame ? clubs[0] : undefined;
  const room = (x: Partial<DemoRoom>): DemoRoom => ({ game, clubs, picks: [], fixtures: [], pool, managers, matches: [], lives: [], squad: [], ...x });
  const spend = (picks: Pick[]) => clubs.forEach((c) => { c.budget_left_m = budget - picks.filter((p) => p.club_id === c.id).reduce((s, p) => s + p.price_m, 0); });

  // ---------------------------------------------------------------- lobby
  if (o.screen === 'lobby' || o.screen === 'club') {
    game.status = 'lobby';
    clubs.forEach((c) => { c.budget_left_m = budget; });
    if (o.screen === 'club' || o.state === 'open') game.max_players = quick ? 2 : Math.min(8, o.n + 2);
    if (o.state === 'fill') { game.max_players = quick ? 2 : Math.min(8, o.n + 2); game.fill_bots = true; }
    if (o.state === 'open' && !quick) clubs.splice(Math.max(1, o.n - 1));
    return room({ clubs, sheet: o.screen === 'club' && myClub ? 'club' : undefined });
  }

  // ---------------------------------------------------------------- draft
  if (o.screen.startsWith('draft')) {
    game.status = 'drafting';
    const myPos = 0;
    const target = o.state === 'mine' || o.state === 'last' || o.state === 'nearly' ? myPos : o.state === 'bot' ? Math.max(humans, 1) % o.n : 1;
    const startRound = o.state === 'nearly' ? squad - 2 : Math.min(squad - 2, 5);
    let p = o.n * startRound;
    while (snake(p, o.n) !== target) p++;
    game.pick_no = p;
    game.pick_deadline = iso(now + (o.state === 'last' ? 5 : game.pick_seconds) * 1000);
    const picks = draft(clubs, pool, squad, budget, p, 11);
    spend(picks);
    return room({ picks, draftView: o.screen === 'draft-players' ? 'players' : 'board' });
  }

  // ---------------------------------------------------------------- season
  const picks = draft(clubs, pool, squad, budget, o.n * squad, 11);
  spend(picks);
  const byId = new Map(pool.map((f) => [f.id, f]));
  const squadOf = (c: Club) => picks.filter((p) => p.club_id === c.id).map((p) => byId.get(p.footballer_id)).filter(Boolean).map((f) => toSquad(f!));
  clubs.forEach((c) => {
    const v = normalizeLineup(squadOf(c), { formation: c.formation });
    c.starting_xi = v.xi; c.xi_roles = v.roles;
    c.bench = squadOf(c).filter((s) => !v.xi.includes(s.id)).slice(0, 9).map((s) => s.id);
  });
  const mySquad = myClub ? squadOf(myClub) : [];
  if (myClub && o.screen === 'kickoff' && o.state === 'nolineup') { myClub.starting_xi = []; myClub.xi_roles = null; }

  const fixtures = fixturesFor(game, clubs);
  const days = Math.max(...fixtures.map((f) => f.matchday));
  const lives: LiveLite[] = [];
  let tab: DemoRoom['tab'] = 'hub';

  const playUpTo = (md: number) => fixtures.forEach((f) => { if (f.matchday < md && f.status !== 'played') play(f, r); });
  const finishAll = () => {
    playUpTo(days + 1);
    if (o.mode === 'tournament') knockouts(fixtures, clubs, r, true, true);
    game.status = 'finished';
  };

  if (o.screen === 'kickoff') {
    const cur = quick ? 1 : Math.min(3, days);
    playUpTo(cur);
    const mine = fixtures.find((f) => f.status !== 'played' && (!myClub || f.home_club_id === myClub.id || f.away_club_id === myClub.id))!;
    const home = mine.home_club_id === myClub?.id;
    if (o.state === 'ready') lives.push({ fixture_id: mine.id, phase: 'pregame', home_ready: home || !myClub, away_ready: !home || !myClub, phase_at: iso(now), paused: false, speed: 'normal', anchor_at: null, starts_at: null });
    if (o.state === 'notready' && !myClub) lives.push({ fixture_id: mine.id, phase: 'pregame', home_ready: true, away_ready: false, phase_at: iso(now), paused: false, speed: 'normal', anchor_at: null, starts_at: null });
    if (o.state === 'countdown') lives.push({ fixture_id: mine.id, phase: 'first_half', home_ready: true, away_ready: true, phase_at: iso(now), paused: false, speed: 'normal', anchor_at: iso(now + 5500), starts_at: null });
    if (o.state === 'live') { mine.status = 'playing'; lives.push({ fixture_id: mine.id, phase: 'first_half', home_ready: true, away_ready: true, phase_at: iso(now - 90_000), paused: false, speed: 'normal', anchor_at: null, starts_at: null }); }
    if (o.state === 'others' || o.state === 'waiting') {
      fixtures.filter((f) => f.matchday === mine.matchday && f.id !== mine.id).forEach((f) => {
        f.status = 'playing';
        lives.push({ fixture_id: f.id, phase: 'first_half', home_ready: true, away_ready: true, phase_at: iso(now - 90_000), paused: false, speed: 'normal', anchor_at: null, starts_at: null });
      });
      if (o.state === 'waiting') play(mine, r);
    }
    if (o.state === 'clock') lives.push({ fixture_id: mine.id, phase: 'pregame', home_ready: home, away_ready: !home, phase_at: iso(now), paused: false, speed: 'normal', anchor_at: null, starts_at: iso(now + 270_000) });
    if (o.state === 'absent') play(mine, r);
    if (o.state === 'warned') {
      if (quick) game.cancel_at = iso(now + 170_000);
      else lives.push({ fixture_id: mine.id, phase: 'pregame', home_ready: false, away_ready: false, phase_at: iso(now), paused: false, speed: 'normal', anchor_at: null, starts_at: iso(now + 290_000) });
    }
    if (o.state === 'cancelled' && quick) game.status = 'cancelled';
    if (o.state === 'fulltime') {
      fixtures.filter((f) => f.matchday === mine.matchday).forEach((f) => play(f, r));
      if (quick) game.status = 'finished';
    }
  } else if (o.screen === 'table') {
    tab = 'table';
    if (o.state === 'early') playUpTo(2);
    else if (o.state === 'mid') playUpTo(Math.ceil(days / 2) + 1);
    else if (o.state === 'knockouts') {
      playUpTo(o.mode === 'tournament' ? days + 1 : days);
      if (o.mode === 'tournament') knockouts(fixtures, clubs, r, false, false);
    } else finishAll();
  } else if (o.screen === 'squad') {
    tab = 'squad';
    playUpTo(quick ? 1 : 2);
  } else if (o.screen === 'board') {
    tab = 'draft';
    playUpTo(quick ? 1 : 2);
  } else if (o.screen === 'champions') {
    finishAll();
  }

  const matches = linesFor(fixtures, clubs, byId, r);
  return room({ picks, fixtures, lives, matches, squad: mySquad, tab, viewClub: o.screen === 'squad' && o.state === 'other' ? clubs[1].id : undefined });
}
