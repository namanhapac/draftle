import { handleSchedule } from '@vercel/schedules';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  ApiFootball, currentSeason, europeSplits, LEAGUES, leagueForm, Matcher, nextInjuries, recentRatings, transferHistory,
  type PlayerUpdate, type PoolRow,
} from '@/lib/form/api-football';

// Nightly player data import from API-Football (Vercel Schedule "import-ratings",
// see vercel.json). Private: only Vercel's scheduler can call it.
//
// Needs env API_FOOTBALL_KEY on a paid plan (the free plan has no current season).
// Each run: form from season + last-5 ratings for all five leagues, the Europe
// split, injuries for the next fixtures, then transfer history for players that
// don't have it yet, until the time budget runs out (later runs carry on).
// Attributes still come from the FC snapshot.
export const maxDuration = 800;
const BUDGET_MS = 680_000;

export const POST = handleSchedule(async (meta) => {
  const admin = createAdminClient();

  // Runs can be delivered twice: the executionId makes the run idempotent.
  const { data: run, error } = await admin
    .from('import_runs')
    .insert({ execution_id: meta.executionId, source: 'api-football' })
    .select('id')
    .single();
  if (error) {
    if (error.code === '23505') return; // already handled this execution
    throw error;
  }

  const key = process.env.API_FOOTBALL_KEY;
  if (!key) {
    await admin.from('import_runs').update({ status: 'skipped', error: 'API_FOOTBALL_KEY is not set', finished_at: new Date().toISOString() }).eq('id', run.id);
    return;
  }

  const detail: Record<string, unknown> = {};
  const errors: string[] = [];
  let written = 0;
  try {
    written = await importAll(admin, new ApiFootball(key), detail, errors);
  } catch (err) {
    errors.push(String(err));
  }
  const status = errors.length && written === 0 ? 'failed' : written === 0 ? 'skipped' : 'ok';
  await admin
    .from('import_runs')
    .update({ status, rows_upserted: written, error: errors.join('\n') || null, detail, finished_at: new Date().toISOString() })
    .eq('id', run.id);
});

type Admin = ReturnType<typeof createAdminClient>;

async function apply(admin: Admin, updates: PlayerUpdate[]): Promise<number> {
  let n = 0;
  for (let i = 0; i < updates.length; i += 500) {
    const { data, error } = await admin.rpc('apply_player_data', { rows: updates.slice(i, i + 500) });
    if (error) throw error;
    n += Number(data ?? 0);
  }
  return n;
}

async function importAll(admin: Admin, api: ApiFootball, detail: Record<string, unknown>, errors: string[]): Promise<number> {
  const started = Date.now();
  const season = currentSeason();
  const pool: PoolRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from('footballers').select('id, name, birth_date, league, source_ids').eq('active', true).range(from, from + 999);
    if (error) throw error;
    pool.push(...(data as PoolRow[]));
    if (!data || data.length < 1000) break;
  }
  const matcher = new Matcher(pool);
  detail.pool = pool.length;
  let written = 0;

  // 1+2. form for every league
  const domestic = new Map<string, number>();
  const leagues: Record<string, unknown> = {};
  for (const league of Object.keys(LEAGUES)) {
    try {
      let recent = new Map<number, number[]>();
      try {
        recent = await recentRatings(api, LEAGUES[league], season);
      } catch (e) {
        errors.push(`${league} recent ratings: ${e}`);
      }
      const r = await leagueForm(api, matcher, league, season, recent);
      for (const [k, v] of r.domestic) domestic.set(k, v);
      written += await apply(admin, r.updates);
      leagues[league] = { apiPlayers: r.apiPlayers, matched: r.updates.length, inPool: pool.filter((f) => f.league === league).length, withRecent: r.updates.filter((u) => u.stats?.recent?.length).length };
    } catch (e) {
      errors.push(`${league} form: ${e}`);
    }
  }
  detail.leagues = leagues;

  // form over the whole pool from the stats just stored (per-league numbers above are only a first pass)
  {
    const { error } = await admin.rpc('recompute_form');
    if (error) errors.push(`recompute form: ${error.message}`);
  }

  // 3. Europe split
  try {
    const ups = await europeSplits(api, matcher, season, domestic);
    await apply(admin, ups);
    detail.europe = ups.length;
  } catch (e) {
    errors.push(`europe: ${e}`);
  }

  // 4. injuries for the next fixtures (stage 1 cleared last run's flags)
  try {
    const out = await nextInjuries(api, matcher, season);
    await apply(admin, [...out].map(([id, o]) => ({ id, stats: { out: o } })));
    detail.injured = out.size;
  } catch (e) {
    errors.push(`injuries: ${e}`);
  }

  // 5. transfer history for linked players who don't have it yet, while time allows
  const { data: todo, error } = await admin
    .from('footballers')
    .select('id, source_ids')
    .eq('active', true)
    .not('source_ids->apif', 'is', null)
    .is('source_ids->af_history', null)
    .limit(3000);
  if (error) errors.push(`history list: ${error.message}`);
  let done = 0;
  const batch: PlayerUpdate[] = [];
  for (const f of todo ?? []) {
    if (Date.now() - started > BUDGET_MS) break;
    try {
      const history = await transferHistory(api, Number((f.source_ids as Record<string, unknown>).apif), season);
      batch.push({ id: f.id, history, src: { af_history: new Date().toISOString().slice(0, 10) } });
      done++;
    } catch (e) {
      errors.push(`history ${f.id}: ${e}`);
      if (errors.length > 20) break;
    }
    if (batch.length >= 200) await apply(admin, batch.splice(0));
  }
  await apply(admin, batch);
  detail.history = { done, remaining: (todo?.length ?? 0) - done };
  detail.requests = api.requests;
  detail.seconds = Math.round((Date.now() - started) / 1000);
  return written + done;
}
