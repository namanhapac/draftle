import 'server-only';
import { createHash, randomInt } from 'node:crypto';
import type { createAdminClient } from '@/lib/supabase/admin';
import { kitColours, legacyLook, type ClubDraft } from '../club-look.ts';
import { BOT_LOOKS } from '../kit.ts';
import { BUDGET, draftOf, FORMATION, ROUNDS, SLOT_ROUNDS, type Taken } from '../first/deal.ts';
import { framesFor, momentsOf, realSeconds, TARGET, type Moment } from '../first/highlights.ts';
import { POOL } from '../first/pool.ts';
import type { ResultCard } from '../first/card.ts';
import type { SharedRun } from '../first/shared.ts';
import { realId, TWIN } from '../portraits.ts';
import { packReplay } from '../engine/match-view.ts';
import { gzipSync } from 'node:zlib';
import { buildSheet, type FootballerRow } from './sheet.ts';
import { ENGINE_VERSION, newSeed, openMatch, resultOfRun } from './run.ts';

type Admin = ReturnType<typeof createAdminClient>;

const RIVALS = [
  ['Robo Rovers', 'ROB', '#1D3557', '#F6EEDC'], ['Circuit City', 'CIR', '#13563B', '#E9A426'], ['Pixel Athletic', 'PIX', '#E9A426', '#22201C'],
  ['Turbo Town', 'TUR', '#22201C', '#E9A426'], ['Glitch Rangers', 'GLI', '#C42E24', '#F6EEDC'],
] as const;
export const rivalOf = (seed: number) => RIVALS[seed % RIVALS.length];

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const newCode = () => Array.from({ length: 7 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

/** One address may play this many first matches an hour, and everyone together this many a day (each costs about 3 s of server time). */
const PER_HOUR = 40;
const PER_DAY = 5000;

export async function overLimit(admin: Admin, address: string): Promise<{ asker: string; over: boolean }> {
  // hashed with the server's own secret, so the stored value can't be turned back into an address
  const asker = createHash('sha256').update(`${process.env.SUPABASE_SECRET_KEY}|${address}`).digest('hex').slice(0, 24);
  const since = (ms: number) => new Date(Date.now() - ms).toISOString();
  const [mine, all] = await Promise.all([
    admin.from('first_runs').select('id', { count: 'exact', head: true }).eq('asker', asker).gt('created_at', since(3600_000)),
    admin.from('first_runs').select('id', { count: 'exact', head: true }).gt('created_at', since(86400_000)),
  ]);
  if (mine.error || all.error) throw mine.error ?? all.error;
  return { asker, over: (mine.count ?? 0) >= PER_HOUR || (all.count ?? 0) >= PER_DAY };
}

// The players on the cards, kept in the server's memory for ten minutes.
let pool: { at: number; byId: Promise<Map<string, FootballerRow>> } | null = null;
export function poolRows(admin: Admin): Promise<Map<string, FootballerRow>> {
  if (!pool || Date.now() - pool.at > 600_000) {
    const ids = [...new Set(Object.values(POOL).flatMap((tiers) => tiers.flat().map((c) => c.id)))];
    const byId = (async () => {
      const { data, error } = await admin.from('footballers')
        .select('id, name, short_name, nation, roles, attrs, form, splits, spells, kit_number, foot, weak_foot, traits').in('id', ids);
      if (error) throw error;
      return new Map((data as FootballerRow[]).map((r) => [r.id, r]));
    })();
    const mine = pool = { at: Date.now(), byId };
    byId.catch(() => { if (pool === mine) pool = null; });
  }
  return pool.byId;
}

/** The first half, so the match can kick off while the second is still being played. */
export interface FirstHalf { clubs: ResultCard['clubs']; moments: Moment[]; replay: string }

/** A day keeps the engine its first match was played on, so an engine update never changes it halfway. */
async function engineOfDay(admin: Admin, day: string): Promise<string> {
  const { data, error } = await admin.from('first_runs').select('engine:match->>engine').eq('daily_on', day).not('match', 'is', null).order('created_at').limit(1).maybeSingle();
  if (error) throw error;
  return (data?.engine as string | null | undefined) ?? ENGINE_VERSION;
}

/**
 * Plays a first match: works the draft out again from the seed and picks, simulates it, and stores it.
 * With a dare the other side is that friend's saved draft instead of a rival.
 * `atHalf` gets the first half's moments as soon as they are known; the whole match starts with the same ones.
 */
export async function playFirstMatch(admin: Admin, seed: number, picks: number[], club: ClubDraft, asker: string,
  { dare, daily }: { dare: SharedRun | null; daily: { day: string; player: string; done: { id: string; code: string } | null } | null }, atHalf: (h: FirstHalf) => Promise<void>) {
  const draft = draftOf(seed, picks, dare?.picks);
  const ids = [...draft.mine, ...draft.his].map((t) => t.card.id);
  const [byId, engine] = await Promise.all([poolRows(admin), daily ? engineOfDay(admin, daily.day) : ENGINE_VERSION]);
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length) throw new Error(`players not in the database: ${missing.join(', ')}`);

  const [rName, rShort, rPrimary, rSecondary] = rivalOf(seed);
  const mineK = kitColours(club.look);
  const both = new Set(draft.mine.map((t) => t.card.id).filter((id) => draft.his.some((t) => t.card.id === id)));
  const xiOf = (t: Taken[]) => SLOT_ROUNDS.map((r) => t[r].card.id);
  const clubs = [
    { name: club.name, short: club.short, primary: mineK.primary, secondary: mineK.secondary, look: club.look, ground: club.ground || null, nick: club.nick || null, est: Number(club.est) || null, manager: null as string | null, managerLook: null as unknown, taken: draft.mine },
    dare ? { ...dare.card.clubs[0], ground: null, nick: null, est: null, manager: null, managerLook: null as unknown, taken: draft.his } :
    { name: rName, short: rShort, primary: rPrimary, secondary: rSecondary, look: legacyLook(rPrimary, rSecondary), ground: null, nick: null, est: null, manager: 'Robo Gaffer', managerLook: BOT_LOOKS[seed % BOT_LOOKS.length] as unknown, taken: draft.his },
  ];
  // the engine tells players apart by id, so a player both sides have gets a second one
  const idFor = (side: number) => (id: string) => (side === 1 && both.has(id) ? id + TWIN : id);
  const sheets = clubs.map((c, side) => buildSheet(
    { id: side ? 'away' : 'home', name: c.name, short_code: c.short, formation: FORMATION, starting_xi: xiOf(c.taken).map(idFor(side)), bench: [], mentality: 'balanced', tactics: {} },
    c.taken.map((t) => ({ ...byId.get(t.card.id)!, id: idFor(side)(t.card.id) })),
  ));
  // the same luck for everyone in the daily draft: the same picks always play the same match
  const matchSeed = daily ? (seed * 48271) % 2 ** 31 : newSeed();
  const m = openMatch(sheets[0], sheets[1], matchSeed, engine);
  const cardClubs = clubs.map(({ name, short, primary, secondary, look }) => ({ name, short, primary, secondary, look })) as ResultCard['clubs'];
  const pack = (moments: Moment[]) => Buffer.from(packReplay({
    engine, teams: m.teams, roster: m.roster, events: m.events.map((e) => ({ ...e, text: undefined })), flights: m.flights, setPieces: [],
    score: [m.score[0], m.score[1]], formations: [m.formationOf(0), m.formationOf(1)], keepers: [m.keeperOf(0), m.keeperOf(1)], slotLog: m.slotLog, formationLog: m.formationLog,
  }, framesFor(m.frames, moments), m.frameStride, (b) => new Uint8Array(gzipSync(b, { level: 6 })))).toString('base64');

  m.runToHalftime();
  const whistle = m.frames[m.frames.length - 1][0];
  const first = momentsOf(m, TARGET / 2);
  await atHalf({ clubs: cardClubs, moments: first, replay: pack(first) });
  m.run();
  const result = resultOfRun(m);
  const moments = [...first, ...momentsOf(m, TARGET - first.reduce((a, x) => a + realSeconds(x), 0), whistle)];

  const nameOf = new Map([...draft.mine, ...draft.his].map((t) => [t.card.id, t.card.name]));
  const best = [...result.playerLines].filter((l) => l.team === 0).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))[0];
  const card: ResultCard = {
    clubs: cardClubs,
    score: result.score,
    goals: moments.filter((x) => x.goal).map((x) => ({ id: x.shooter, name: nameOf.get(realId(x.shooter)) ?? '', minute: x.minute, team: x.team })),
    star: { id: best.id, name: nameOf.get(best.id) ?? '', role: ROUNDS[draft.mine.findIndex((t) => t.card.id === best.id)].role, rating: best.rating },
    xi: draft.mine.map((t) => t.card.name),
  };
  const spent = (t: Taken[]) => t.reduce((a, x) => a + x.card.price, 0);
  const match = {
    seed: matchSeed, engine, budget: BUDGET, formation: FORMATION, score: result.score, sheets,
    events: result.events, stats: result.stats, lines: result.playerLines,
    clubs: clubs.map(({ taken, ...c }) => ({ ...c, left: Math.max(0, BUDGET - spent(taken)), xi: xiOf(taken), picks: taken.map((t) => ({ id: t.card.id, price: t.card.price })) })),
  };
  const out = { card, moments, replay: pack(moments) };
  if (daily?.done) return { run: daily.done.id, code: daily.done.code, ...out };
  const { data: run, error: insErr } = await admin.from('first_runs')
    .insert({ code: newCode(), seed, picks, card, match, asker, dare_of: dare?.id ?? null, daily_on: daily?.day ?? null, owner_id: daily?.player ?? null }).select('id, code').single();
  if (insErr) throw insErr;
  return { run: run.id as string, code: run.code as string, ...out };
}
