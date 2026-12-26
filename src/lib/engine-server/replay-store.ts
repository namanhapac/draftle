import 'server-only';
import type { createAdminClient } from '@/lib/supabase/admin';
import { allChanges, type HalftimeChanges, type LiveRow, type TimedChange } from '../live-shared.ts';
import { buildReplay, replayKey, type ReplayInput, type Simulated } from './replay.ts';
import { replayable, UNMARKED_LIVE_ENGINE } from './run.ts';

type Admin = ReturnType<typeof createAdminClient>;
const BUCKET = 'replays';
/** Signed links last long enough for a whole match on Slow plus half-time. */
const LINK_SECONDS = 60 * 60;

/** Which replay a screen wants: the live first half (no changes yet, with the half-time state) or the match as it is now. */
export type ReplayPart = 'first' | 'final';

const pathOf = (gameId: string, fixtureId: string, key: string) => `${gameId}/${fixtureId}/${key}.bin`;

/** Uploads a replay file (same inputs always give the same file, so overwriting is harmless). */
async function upload(admin: Admin, path: string, file: Uint8Array) {
  const { error } = await admin.storage.from(BUCKET).upload(path, file, { contentType: 'application/octet-stream', upsert: true, cacheControl: '31536000' });
  if (error) throw error;
}

/**
 * Stores the replay for these inputs, built from an already simulated match
 * when there is one. Called when a match is played so the first viewer never waits.
 */
export async function storeReplay(admin: Admin, gameId: string, fixtureId: string, input: ReplayInput, sim?: Simulated, file?: Uint8Array) {
  try {
    await upload(admin, pathOf(gameId, fixtureId, replayKey(input)), file ?? buildReplay(input, sim));
  } catch (e) {
    // the replay route builds it on demand if this failed
    console.error('storing replay failed', fixtureId, e);
  }
}

/** A signed link to the replay, building and storing it first if it isn't there yet. */
export async function replayLink(admin: Admin, gameId: string, fixtureId: string, input: ReplayInput): Promise<string> {
  const path = pathOf(gameId, fixtureId, replayKey(input));
  const sign = () => admin.storage.from(BUCKET).createSignedUrl(path, LINK_SECONDS);
  let { data } = await sign();
  if (!data?.signedUrl) {
    await upload(admin, path, buildReplay(input));
    ({ data } = await sign());
  }
  if (!data?.signedUrl) throw new Error('Could not sign the replay link');
  return data.signedUrl;
}

/** The replay file itself, for the server's own use (the score of a live match). */
export async function readReplay(admin: Admin, gameId: string, fixtureId: string, input: ReplayInput): Promise<Uint8Array> {
  const { data } = await admin.storage.from(BUCKET).download(pathOf(gameId, fixtureId, replayKey(input)));
  return data ? new Uint8Array(await data.arrayBuffer()) : buildReplay(input);
}

interface MatchSource {
  seed: number; engine_version: string; home_sheet: ReplayInput['home']; away_sheet: ReplayInput['away'];
  ht_changes?: HalftimeChanges | null;
  changes?: TimedChange[] | null;
}

/** The replay inputs for a stored match. */
export function inputFromMatch(row: MatchSource, part: ReplayPart): ReplayInput | null {
  if (!replayable(row.engine_version, [row.home_sheet.formation, row.away_sheet.formation])) return null;
  const all = allChanges(row.changes, row.ht_changes);
  // the first half as it was played: the changes made before the whistle
  const changes: TimedChange[] = part === 'first' ? all.filter((c) => c.at !== 'ht' && c.half === 1) : all;
  return { home: row.home_sheet, away: row.away_sheet, seed: Number(row.seed), version: row.engine_version, changes, withHalftime: part === 'first' };
}

/**
 * The replay inputs for a live match. Up to half-time: the match with the changes made so far
 * (it paces the half) and the half-time state; from the second half on: with every change.
 */
export function inputFromLive(live: Pick<LiveRow, 'seed' | 'home_sheet' | 'away_sheet' | 'ht_changes' | 'phase'> & { changes?: TimedChange[] | null; engine_version?: string | null }, part: ReplayPart): ReplayInput | null {
  if (live.seed == null || !live.home_sheet || !live.away_sheet) return null;
  const second = part === 'final' && (live.phase === 'second_half' || live.phase === 'done');
  return {
    home: live.home_sheet, away: live.away_sheet, seed: Number(live.seed), version: live.engine_version ?? UNMARKED_LIVE_ENGINE,
    changes: second ? allChanges(live.changes, live.ht_changes) : (live.changes ?? []).filter((c) => c.half !== 2), withHalftime: !second,
  };
}
