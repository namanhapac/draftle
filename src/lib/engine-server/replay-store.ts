import 'server-only';
import type { createAdminClient } from '@/lib/supabase/admin';
import type { SpatialMatch } from '../engine/spatial.ts';
import { timedFromHalftime, type HalftimeChanges, type LiveRow, type TimedChange } from '../live-shared.ts';
import { buildReplay, replayKey, type ReplayInput } from './replay.ts';
import { ENGINE_VERSION, replayable } from './run.ts';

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
export async function storeReplay(admin: Admin, gameId: string, fixtureId: string, input: ReplayInput, match?: SpatialMatch) {
  try {
    await upload(admin, pathOf(gameId, fixtureId, replayKey(input)), buildReplay(input, match));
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

interface MatchSource {
  seed: number; engine_version: string; home_sheet: ReplayInput['home']; away_sheet: ReplayInput['away'];
  ht_changes?: HalftimeChanges | null;
}

/** The replay inputs for a stored match. */
export function inputFromMatch(row: MatchSource, part: ReplayPart): ReplayInput | null {
  if (!replayable(row.engine_version, [row.home_sheet.formation, row.away_sheet.formation])) return null;
  const changes: TimedChange[] = part === 'first' ? [] : timedFromHalftime(row.ht_changes);
  return { home: row.home_sheet, away: row.away_sheet, seed: Number(row.seed), version: row.engine_version, changes, withHalftime: part === 'first' };
}

/** The replay inputs for a live match: the first half plays the no-change match; from the second half on, with the half-time changes. */
export function inputFromLive(live: Pick<LiveRow, 'seed' | 'home_sheet' | 'away_sheet' | 'ht_changes' | 'phase'>, part: ReplayPart): ReplayInput | null {
  if (live.seed == null || !live.home_sheet || !live.away_sheet) return null;
  const second = part === 'final' && (live.phase === 'second_half' || live.phase === 'done');
  return {
    home: live.home_sheet, away: live.away_sheet, seed: Number(live.seed), version: ENGINE_VERSION,
    changes: second ? timedFromHalftime(live.ht_changes) : [], withHalftime: !second,
  };
}
