import 'server-only';
import { after } from 'next/server';
import type { createAdminClient } from '@/lib/supabase/admin';
import { SPATIAL } from '../engine/spatial.ts';
import { botTalk, type TalkTone } from '../engine/talks.ts';
import { holdsUpOthers, KICKOFF_LEAD, LIVE_SERVER_COLUMNS, movesOnAt, READY_LIMIT, READY_STALE } from '../live-shared.ts';
import { liveState } from './live-state.ts';
import { engineFor } from './engine-for.ts';
import { finishFixture, loadSheets, playBotFixtures, type FixtureRef } from './play-fixture.ts';
import { resultOf, runToHalftime, type HalftimeChanges, type LiveRow } from './live.ts';
import { shootout } from './penalties.ts';
import { simulateReplay, takePrepared, type Simulated } from './replay.ts';
import { inputFromLive, storeReplay } from './replay-store.ts';
import { newSeed, UNMARKED_LIVE_ENGINE } from './run.ts';

// The steps a live match takes on the server: into the second half, to full time, and on by
// itself when it is left standing while others wait. The live route and the move-on route use them.

type Admin = ReturnType<typeof createAdminClient>;

/**
 * Kicks the match off with both clubs as they are saved now (a club with no saved lineup gets the
 * best one from its squad). It starts by itself KICKOFF_LEAD seconds later. False when it has already started.
 */
export async function kickOffMatch(admin: Admin, fixture: FixtureRef): Promise<boolean> {
  return claimed(admin, fixture, async (sheets, engine, seed) => {
    // the first half's replay is stored before any screen asks for it
    const input = inputFromLive({ seed, home_sheet: sheets[0], away_sheet: sheets[1], ht_changes: {}, phase: 'first_half', engine_version: engine }, 'first')!;
    await storeReplay(admin, fixture.game_id, fixture.id, input, simulateReplay(input, undefined, true));
    // from now, not from when Ready was pressed: with other matches kicking off, this can take a while
    const now = Date.now(), at = new Date(now).toISOString();
    const { error } = await admin.from('live_matches').update({
      phase: 'first_half', seed, engine_version: engine, home_sheet: sheets[0], away_sheet: sheets[1], ht_changes: {},
      ht_home_ready: false, ht_away_ready: false, speed: 'normal', anchor_vt: 0,
      anchor_at: new Date(now + KICKOFF_LEAD * 1000).toISOString(), phase_at: at, paused: false, paused_by: null, starts_at: null, held_left: null, updated_at: at,
    }).eq('fixture_id', fixture.id).eq('phase', 'pregame');
    if (error) throw error;
  });
}

/**
 * Neither manager pressed Ready while others waited: the match is simulated straight to its result,
 * with the lineups as saved and an assistant looking after each absent side from half-time.
 */
async function simulateUnready(admin: Admin, fixture: FixtureRef, before: LiveRow, homeHuman: boolean, awayHuman: boolean): Promise<boolean> {
  const done = await claimed(admin, fixture, async (sheets, engine, seed) => {
    const live: LiveRow = { ...before, seed, engine_version: engine, home_sheet: sheets[0], away_sheet: sheets[1], changes: [], ht_changes: {}, phase: 'second_half' };
    const changes: HalftimeChanges = {};
    if (await teamTalksOn(admin, fixture.game_id)) addBotTalks(live, changes, homeHuman, awayHuman);
    if (homeHuman) changes.home = { assistant: true };
    if (awayHuman) changes.away = { assistant: true };
    const input = inputFromLive({ ...live, ht_changes: changes }, 'final')!;
    const sim = simulateReplay(input, undefined, true);
    await Promise.all([storeMatch(admin, fixture, live, changes, sim.m), storeReplay(admin, fixture.game_id, fixture.id, input, sim)]);
    const { data: match, error: e2 } = await admin.from('matches').select('home_score, away_score, home_pens, away_pens').eq('fixture_id', fixture.id).single();
    if (e2) throw e2;
    await finishFixture(admin, fixture, match);
    const at = new Date().toISOString();
    const { error } = await admin.from('live_matches').update({
      phase: 'done', seed, engine_version: engine, home_sheet: sheets[0], away_sheet: sheets[1], ht_changes: changes,
      home_ready: false, away_ready: false, phase_at: at, starts_at: null, held_left: null, updated_at: at,
    }).eq('fixture_id', fixture.id).eq('phase', 'pregame');
    if (error) throw error;
  });
  if (done) after(() => playBotFixtures(admin, fixture.game_id));
  return done;
}

/** Takes the match for one caller and hands over what it is played with. False when someone else has it. */
async function claimed(admin: Admin, fixture: FixtureRef, play: (sheets: Awaited<ReturnType<typeof loadSheets>>, engine: string, seed: number) => Promise<void>): Promise<boolean> {
  const { data: mine } = await admin.from('fixtures').update({ status: 'playing' }).eq('id', fixture.id).eq('status', 'scheduled').select('id').maybeSingle();
  if (!mine) return false;
  try {
    // the engine is settled here and kept for the whole match
    const [sheets, engine] = await Promise.all([loadSheets(admin, fixture), engineFor(admin, fixture.game_id)]);
    await play(sheets, engine, newSeed());
  } catch (e) {
    // let the managers press Ready again rather than hold up the matchday
    await admin.from('fixtures').update({ status: 'scheduled' }).eq('id', fixture.id).eq('status', 'playing');
    throw e;
  }
  return true;
}

/** Gives these matches READY_LIMIT to kick off, where others in the game wait for them and no clock is on yet. */
export async function startKickOffClock(admin: Admin, gameId: string, fixtures: Pick<FixtureRef, 'id' | 'home_club_id' | 'away_club_id'>[]) {
  const { data: clubs, error } = await admin.from('clubs').select('id, owner_id, is_bot').eq('game_id', gameId);
  if (error) throw error;
  const ids = fixtures.filter((f) => holdsUpOthers(clubs, f)).map((f) => f.id);
  if (!ids.length) return;
  const { error: e1 } = await admin.from('live_matches').upsert(ids.map((id) => ({ fixture_id: id, game_id: gameId })), { onConflict: 'fixture_id', ignoreDuplicates: true });
  if (e1) throw e1;
  const { error: e2 } = await admin.from('live_matches').update({ starts_at: new Date(Date.now() + READY_LIMIT * 1000).toISOString() })
    .in('fixture_id', ids).eq('phase', 'pregame').is('starts_at', null).is('held_left', null);
  if (e2) throw e2;
}

/** Puts every match of the matchday that a person plays in, and that hasn't kicked off, on the clock. A final waits for both finalists. */
export async function startMatchdayClock(admin: Admin, gameId: string, matchday: number) {
  const [{ data: day, error }, { data: clubs, error: e2 }] = await Promise.all([
    admin.from('fixtures').select('id, home_club_id, away_club_id').eq('game_id', gameId).eq('matchday', matchday).eq('status', 'scheduled').neq('stage', 'final'),
    admin.from('clubs').select('id, owner_id, is_bot').eq('game_id', gameId),
  ]);
  if (error ?? e2) throw error ?? e2;
  const human = (id: string) => clubs!.some((c) => c.id === id && !c.is_bot && !!c.owner_id);
  // bot v bot matches play themselves
  await startKickOffClock(admin, gameId, day!.filter((f) => human(f.home_club_id) || human(f.away_club_id)));
}

/** Whether the game uses half-time team talks (a lobby setting, on by default). */
export async function teamTalksOn(admin: Admin, gameId: string) {
  const { data } = await admin.from('games').select('team_talks').eq('id', gameId).maybeSingle();
  return data?.team_talks !== false;
}

/** A bot manager gives the in-character talk that suits the score best. */
export function addBotTalks(live: LiveRow, changes: HalftimeChanges, homeHuman: boolean, awayHuman: boolean) {
  const ht = runToHalftime(live.home_sheet!, live.away_sheet!, Number(live.seed), live.changes ?? [], live.engine_version ?? UNMARKED_LIVE_ENGINE, true);
  const fit = (tone: TalkTone, diff: number) => SPATIAL.momentum.talk[diff > 0 ? 'ahead' : diff < 0 ? 'behind' : 'level'][tone];
  for (const [side, t, isHuman] of [['home', 0, homeHuman], ['away', 1, awayHuman]] as const) {
    if (isHuman || changes[side]?.talk) continue;
    const talk = botTalk(ht.teams[t].philosophy, ht.score[t] - ht.score[t === 0 ? 1 : 0], fit);
    if (talk) changes[side] = { ...(changes[side] ?? {}), talk };
  }
}

/** Stores the match as it now stands (score, events, ratings), with every change made. */
export async function storeMatch(admin: Admin, fixture: FixtureRef, live: LiveRow, changes: HalftimeChanges, m: Simulated['m']) {
  const seed = Number(live.seed);
  const res = resultOf(m);
  const [hs, as] = res.score;
  const knockout = fixture.stage === 'semi' || fixture.stage === 'final';
  const pens = knockout && hs === as ? shootout(live.home_sheet!, live.away_sheet!, seed) : null;
  const { error } = await admin.from('matches').upsert({
    fixture_id: fixture.id, game_id: fixture.game_id, seed, engine_version: live.engine_version ?? UNMARKED_LIVE_ENGINE,
    home_sheet: live.home_sheet, away_sheet: live.away_sheet, ht_changes: changes, changes: live.changes ?? [],
    home_score: hs, away_score: as, home_pens: pens?.score[0] ?? null, away_pens: pens?.score[1] ?? null,
    events: res.events, stats: pens ? { ...res.stats, shootout: pens.kicks } : res.stats, player_lines: res.playerLines,
  });
  if (error) throw error;
}

/** Plays out the match with both sides' changes, stores it, and restarts the clock at half-time. */
export async function startSecondHalf(admin: Admin, fixture: FixtureRef, live: LiveRow, changes: HalftimeChanges, now: number) {
  const input = inputFromLive({ ...live, ht_changes: changes, phase: 'second_half' }, 'final')!;
  const done = takePrepared(input);
  const sim = done?.sim ?? simulateReplay(input, undefined, true);
  const htT = sim.m.events.find((e) => e.kind === 'halftime')?.t ?? 0;
  // the match, and the second half's replay (the whole match with the changes), from this run
  await Promise.all([storeMatch(admin, fixture, live, changes, sim.m), storeReplay(admin, fixture.game_id, fixture.id, input, sim, done?.file)]);
  await admin.from('live_matches').update({
    phase: 'second_half', ht_changes: changes, anchor_vt: htT, anchor_at: new Date(now + 3000).toISOString(), paused: false, paused_by: null, managing: null, injury: null,
    phase_at: new Date(now).toISOString(), updated_at: new Date(now).toISOString(),
  }).eq('fixture_id', fixture.id).eq('phase', 'halftime');
}

/** Full time: the stored result goes into the table and the game moves on. False when someone else already did it. */
export async function finishLive(admin: Admin, fixture: FixtureRef, now: number): Promise<boolean | 'not stored'> {
  const { data: match } = await admin.from('matches').select('home_score, away_score, home_pens, away_pens').eq('fixture_id', fixture.id).maybeSingle();
  if (!match) return 'not stored';
  const at = new Date(now).toISOString();
  const { data } = await admin.from('live_matches').update({ phase: 'done', phase_at: at, updated_at: at }).eq('fixture_id', fixture.id).eq('phase', 'second_half').select('fixture_id');
  if (!data?.length) return false;
  await finishFixture(admin, fixture, match);
  after(() => playBotFixtures(admin, fixture.game_id));
  return true;
}

/** Seconds since a manager's screen last showed the match after which they are away (a hidden tab reports once a minute). */
const AWAY_AFTER = 90;

/**
 * Moves on live matches that have stood still for too long (movesOnAt) while other managers wait: a match
 * starts without a manager who isn't ready, or is simulated when neither is, a pause ends, half-time
 * restarts, an unwatched half reaches its whistle. A match none of its managers has on screen any more
 * moves on the same way whoever waits, so leaving one always ends in a result. Each step counts from when
 * it was due, so a match everyone walked away from an hour ago goes straight to its result. Safe to call
 * from several screens at once: every step only applies to the row it read.
 * With a game: its matches. Without: every match in play (the move-on job).
 */
export async function moveOn(admin: Admin, gameId?: string): Promise<number> {
  const base = admin.from('live_matches').select('fixture_id, game_id, phase');
  const { data: lives } = await (gameId
    ? base.eq('game_id', gameId).in('phase', ['pregame', 'first_half', 'halftime', 'second_half'])
    : base.in('phase', ['first_half', 'halftime', 'second_half']).limit(500));
  if (!lives?.length) return 0;
  const games = [...new Set(lives.map((l) => l.game_id as string))], ids = lives.map((l) => l.fixture_id as string);
  const [{ data: clubs }, { data: fixtures }, { data: seen }] = await Promise.all([
    admin.from('clubs').select('id, game_id, owner_id, is_bot').in('game_id', games),
    admin.from('fixtures').select('id, game_id, matchday, home_club_id, away_club_id, stage').in('id', ids),
    admin.from('match_seen').select('fixture_id').in('fixture_id', ids).gt('seen_at', new Date(Date.now() - AWAY_AFTER * 1000).toISOString()),
  ]);
  if (!clubs || !fixtures || !seen) return 0;
  const human = (id: string) => clubs.some((c) => c.id === id && !c.is_bot && !!c.owner_id);
  const steps = await Promise.all(fixtures.map(async (f) => {
    const away = !seen.some((x) => x.fixture_id === f.id);
    const waited = holdsUpOthers(clubs.filter((c) => c.game_id === f.game_id), f) || (await holdsUpAnotherGame(admin, clubs, f));
    if (!waited && (!away || lives.find((l) => l.fixture_id === f.id)?.phase === 'pregame')) return 0;
    let n = 0;
    // kick-off, paused, first half, half-time, second half, done
    for (; n < 7; n++) if (!(await moveOnce(admin, f as FixtureRef, human(f.home_club_id), human(f.away_club_id), away))) break;
    return n;
  }));
  return steps.reduce((a, b) => a + b, 0);
}

/** Whether a kick-off clock in another game is on hold until one of this match's managers is back. */
async function holdsUpAnotherGame(admin: Admin, clubs: { id: string; owner_id: string | null; is_bot: boolean }[], f: { game_id: string; home_club_id: string; away_club_id: string }): Promise<boolean> {
  const owners = clubs.filter((c) => (c.id === f.home_club_id || c.id === f.away_club_id) && c.owner_id && !c.is_bot).map((c) => c.owner_id!);
  if (!owners.length) return false;
  const { data } = await admin.from('live_matches').select('game_id, games!inner(clubs!inner(owner_id))').not('held_left', 'is', null).neq('game_id', f.game_id).in('games.clubs.owner_id', owners).limit(1);
  return !!data?.length;
}

/** One step for one match, if it is due. */
async function moveOnce(admin: Admin, fixture: FixtureRef, homeHuman: boolean, awayHuman: boolean, away: boolean): Promise<boolean> {
  const { data } = await admin.from('live_matches').select(LIVE_SERVER_COLUMNS).eq('fixture_id', fixture.id).maybeSingle();
  const live = data as LiveRow | null;
  let due = live ? movesOnAt(live) : null;
  if (!live || due === null) return false;
  if (Date.now() < due) {
    // nobody's screen reports the whistle of a match its managers have left
    if (!away || live.paused || (live.phase !== 'first_half' && live.phase !== 'second_half') || !(await liveState(admin, live))?.whistle) return false;
    due = Date.now();
  }
  if (live.phase === 'pregame') {
    if (fixture.stage === 'final') return false; // it waits for both finalists
    if (Date.now() - due > READY_STALE * 1000) {
      const again = new Date(Date.now() + READY_LIMIT * 1000).toISOString();
      await admin.from('live_matches').update({ starts_at: again }).eq('fixture_id', fixture.id).eq('phase', 'pregame').eq('starts_at', live.starts_at!);
      return false;
    }
    return live.home_ready || live.away_ready ? kickOffMatch(admin, fixture) : simulateUnready(admin, fixture, live, homeHuman, awayHuman);
  }
  const at = new Date(due).toISOString();
  /** Applies only while the match still stands where it was read. */
  const step = async (patch: Record<string, unknown>, only?: string) => {
    const q = admin.from('live_matches').update({ ...patch, updated_at: new Date().toISOString() })
      .eq('fixture_id', fixture.id).eq('phase', live.phase).eq('phase_at', live.phase_at).eq('paused', live.paused).eq('anchor_at', live.anchor_at!);
    const { data: done, error } = await (only ? q.or(only) : q).select('fixture_id');
    if (error) throw error;
    return !!done?.length;
  };
  if (live.phase !== 'halftime' && live.paused) return step({ paused: false, paused_by: null, managing: null, injury: null, anchor_at: at });
  if (live.phase === 'first_half') return step({ phase: 'halftime', phase_at: at });
  if (live.phase === 'second_half') return (await finishLive(admin, fixture, Date.now())) === true;

  // Half-time: whatever each manager had confirmed goes in. Marking both ready first closes the
  // door, so a change confirmed from now on can't differ from the match being played out here.
  // One caller plays it out; if both have been ready for 30 s and it still stands here, that one died.
  const stale = new Date(Date.now() - 30_000).toISOString();
  if (!(await step({ ht_home_ready: true, ht_away_ready: true }, `ht_home_ready.eq.false,ht_away_ready.eq.false,updated_at.lt.${stale}`))) return false;
  const { data: cur, error } = await admin.from('live_matches').select('ht_changes').eq('fixture_id', fixture.id).single();
  if (error) throw error;
  const changes = { ...((cur.ht_changes as HalftimeChanges | null) ?? {}) };
  if (await teamTalksOn(admin, fixture.game_id)) addBotTalks(live, changes, homeHuman, awayHuman);
  // No screen of theirs was open to restart it: a manager who hadn't confirmed is away, so an assistant takes over.
  for (const [side, isHuman, ready] of [['home', homeHuman, live.ht_home_ready], ['away', awayHuman, live.ht_away_ready]] as const) {
    if (isHuman && !ready) changes[side] = { ...(changes[side] ?? {}), assistant: true };
  }
  await startSecondHalf(admin, fixture, live, changes, due);
  return true;
}
