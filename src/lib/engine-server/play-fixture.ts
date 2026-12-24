import 'server-only';
import type { createAdminClient } from '@/lib/supabase/admin';
import { buildSheet, type ClubRow, type FootballerRow } from './sheet.ts';
import { engineFor } from './engine-for.ts';
import { newSeed, simulateWithMatch } from './run.ts';
import { storeReplay } from './replay-store.ts';
import { shootout } from './penalties.ts';
import { PLAYED_COLUMNS, playedMatches, type StoredLines } from '../played.ts';
import { seasonState, type PlayedMatch } from '../engine/season.ts';
import type { TeamSheet } from '../engine/types.ts';

type Admin = ReturnType<typeof createAdminClient>;
export interface FixtureRef { id: string; game_id: string; matchday: number; home_club_id: string; away_club_id: string; stage: string }

export type PlayResult =
  | { ok: true; match: Record<string, unknown>; replay?: boolean }
  | { ok: false; status: number; error: string };

/**
 * Simulates one fixture on the server and stores the match. Callers check that
 * the person asking may see the fixture; this only uses the admin client.
 */
export async function playFixture(admin: Admin, fixture: FixtureRef): Promise<PlayResult> {
  const { id } = fixture;
  const { data: existing } = await admin.from('matches').select('*').eq('fixture_id', id).maybeSingle();
  if (existing) return { ok: true, match: existing, replay: true };

  // earlier matchdays must be played first
  const { count: earlier } = await admin
    .from('fixtures')
    .select('id', { count: 'exact', head: true })
    .eq('game_id', fixture.game_id)
    .lt('matchday', fixture.matchday)
    .neq('status', 'played');
  if (earlier) return { ok: false, status: 409, error: 'Play the earlier matchdays first' };

  // claim the fixture so two clicks can't both simulate it
  const { data: claimed } = await admin
    .from('fixtures')
    .update({ status: 'playing' })
    .eq('id', id)
    .eq('status', 'scheduled')
    .select('id')
    .maybeSingle();
  if (!claimed) return { ok: false, status: 409, error: 'This match is already being played' };

  try {
    const [sheets, version] = await Promise.all([loadSheets(admin, fixture), engineFor(admin, fixture.game_id)]);

    const seed = newSeed();
    const { match: sim, result } = simulateWithMatch(sheets[0], sheets[1], seed, version);
    const [hs, as] = result.score;
    const knockout = fixture.stage === 'semi' || fixture.stage === 'final';
    const pens = knockout && hs === as ? shootout(sheets[0], sheets[1], seed) : null;
    const match = {
      fixture_id: id,
      game_id: fixture.game_id,
      seed,
      engine_version: version,
      home_sheet: sheets[0],
      away_sheet: sheets[1],
      home_score: hs,
      away_score: as,
      home_pens: pens?.score[0] ?? null,
      away_pens: pens?.score[1] ?? null,
      events: result.events,
      stats: pens ? { ...result.stats, shootout: pens.kicks } : result.stats,
      player_lines: result.playerLines,
    };
    const { error: insErr } = await admin.from('matches').insert(match);
    if (insErr) throw insErr;
    // the replay file the match page plays (built from the run we already have)
    await storeReplay(admin, fixture.game_id, id, { home: sheets[0], away: sheets[1], seed, version, changes: [] }, { m: sim, ht: null });
    await finishFixture(admin, fixture, match);

    return { ok: true, match };
  } catch (err) {
    await admin.from('fixtures').update({ status: 'scheduled' }).eq('id', id).eq('status', 'playing');
    console.error('match failed', err);
    return { ok: false, status: 500, error: 'The match could not be simulated' };
  }
}

/** Both clubs' team sheets as they stand now (lineup, tactics, squad). */
export async function loadSheets(admin: Admin, fixture: Pick<FixtureRef, 'home_club_id' | 'away_club_id'>): Promise<[TeamSheet, TeamSheet]> {
  const sheets = await Promise.all(
    [fixture.home_club_id, fixture.away_club_id].map(async (clubId) => {
      const { data: club, error } = await admin
        .from('clubs')
        .select('id, name, short_code, formation, starting_xi, bench, mentality, tactics, xi_roles, set_pieces, philosophy, owner_id, is_bot')
        .eq('id', clubId)
        .single();
      if (error) throw error;
      const [{ data: picks, error: e2 }, played] = await Promise.all([admin
        .from('draft_picks')
        .select('footballers (id, name, short_name, nation, roles, attrs, form, splits, spells, kit_number, foot, weak_foot, traits)')
        .eq('club_id', clubId), playedBy(admin, clubId)]);
      if (e2) throw e2;
      const squad = (picks ?? []).map((p) => p.footballers as unknown as FootballerRow);
      return buildSheet(club as ClubRow, squad, seasonState(played));
    }),
  );
  return [sheets[0], sheets[1]];
}

/** The matches a club has played, oldest first: what its legs and its grasp of each shape come from. */
async function playedBy(admin: Admin, clubId: string): Promise<PlayedMatch[]> {
  const { data: fx, error } = await admin
    .from('fixtures')
    .select('id, home_club_id')
    .or(`home_club_id.eq.${clubId},away_club_id.eq.${clubId}`)
    .eq('status', 'played')
    .order('matchday');
  if (error) throw error;
  if (!fx.length) return [];
  const { data: ms, error: e2 } = await admin
    .from('matches')
    .select(PLAYED_COLUMNS)
    .in('fixture_id', fx.map((f) => f.id));
  if (e2) throw e2;
  return playedMatches(clubId, fx, (ms ?? []) as unknown as StoredLines[]);
}

/** Marks a fixture played from its stored match, then moves the game on. */
export async function finishFixture(admin: Admin, fixture: FixtureRef, match: { home_score: number; away_score: number; home_pens: number | null; away_pens: number | null }) {
  const { home_score: hs, away_score: as, home_pens: hp, away_pens: ap } = match;
  const winner =
    hs > as || (hp != null && ap != null && hp > ap) ? fixture.home_club_id
    : as > hs || (hp != null && ap != null && ap > hp) ? fixture.away_club_id
    : null;
  await admin
    .from('fixtures')
    .update({ status: 'played', home_score: hs, away_score: as, home_pens: hp, away_pens: ap, winner_club_id: winner, played_at: new Date().toISOString() })
    .eq('id', fixture.id);
  // round complete: create the next knockout round, or end the game
  const { error: advErr } = await admin.rpc('advance_game', { p_game_id: fixture.game_id });
  if (advErr) console.error('advance_game failed', advErr);
}

/**
 * Plays every bot vs bot fixture that is up next, matchday by matchday, and
 * stops at the first matchday that still waits on a human's match. Safe to call
 * from several places at once: each fixture is claimed before it is played.
 */
export async function playBotFixtures(admin: Admin, gameId: string): Promise<number> {
  const { data: bots } = await admin.from('clubs').select('id').eq('game_id', gameId).eq('is_bot', true);
  const botIds = new Set((bots ?? []).map((c) => c.id as string));
  if (botIds.size < 2) return 0;
  let played = 0;
  for (let guard = 0; guard < 100; guard++) {
    const { data: open } = await admin
      .from('fixtures')
      .select('id, game_id, matchday, home_club_id, away_club_id, stage, status')
      .eq('game_id', gameId)
      .neq('status', 'played')
      .order('matchday');
    if (!open?.length) break;
    const next = open[0].matchday;
    const todo = open.filter(
      (f) => f.matchday === next && f.status === 'scheduled' && botIds.has(f.home_club_id) && botIds.has(f.away_club_id),
    );
    if (!todo.length) break;
    const results = await Promise.all(todo.map((f) => playFixture(admin, f as FixtureRef)));
    const ok = results.filter((r) => r.ok && !r.replay).length;
    played += ok;
    if (!ok) break;
  }
  return played;
}
