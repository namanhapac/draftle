import { handleSchedule } from '@vercel/schedules';
import { createAdminClient } from '@/lib/supabase/admin';
import { currentSeason, LEAGUES, leagueForm, type PoolRow } from '@/lib/form/api-football';

// Nightly live form import (Vercel Schedule "import-ratings", see vercel.json).
// Private: only Vercel's scheduler can call it.
//
// Source: API-Football season player stats (env API_FOOTBALL_KEY). On the free
// plan (100 requests/day, 10/minute) one league is refreshed per night, the one
// updated longest ago, so each league refreshes every 5 days. With
// API_FOOTBALL_PLAN=pro all five leagues refresh every night.
// Ratings (attrs) still come from the FC snapshot; this sets form + season stats.
export const maxDuration = 800;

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

  const finish = (status: 'ok' | 'skipped' | 'failed', rows: number, err?: string) =>
    admin.from('import_runs').update({ status, rows_upserted: rows, error: err ?? null, finished_at: new Date().toISOString() }).eq('id', run.id);

  const key = process.env.API_FOOTBALL_KEY;
  if (!key) {
    await finish('skipped', 0, 'API_FOOTBALL_KEY is not set');
    return;
  }

  try {
    const rows = await importForm(admin, key, process.env.API_FOOTBALL_PLAN === 'pro');
    await finish(rows === 0 ? 'skipped' : 'ok', rows);
  } catch (err) {
    await finish('failed', 0, String(err));
    throw err;
  }
});

async function importForm(admin: ReturnType<typeof createAdminClient>, key: string, pro: boolean): Promise<number> {
  const pool: (PoolRow & { season_stats: { updated?: string } | null })[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin
      .from('footballers')
      .select('id, name, birth_date, league, source_ids, season_stats')
      .eq('active', true)
      .range(from, from + 999);
    if (error) throw error;
    pool.push(...(data as typeof pool));
    if (!data || data.length < 1000) break;
  }

  // free plan: the league whose stats are oldest; pro: all of them
  const lastUpdate = (league: string) =>
    pool.filter((f) => f.league === league).reduce((m, f) => (f.season_stats?.updated ?? '') > m ? f.season_stats!.updated! : m, '');
  const leagues = Object.keys(LEAGUES).sort((a, b) => lastUpdate(a).localeCompare(lastUpdate(b)));
  const todo = pro ? leagues : leagues.slice(0, 1);

  let written = 0;
  for (const league of todo) {
    const { rows } = await leagueForm({ key, league, season: currentSeason(), pool, pauseMs: pro ? 300 : 6_500 });
    for (let i = 0; i < rows.length; i += 500) {
      const { data, error } = await admin.rpc('apply_form', { rows: rows.slice(i, i + 500) });
      if (error) throw error;
      written += Number(data ?? 0);
    }
  }
  return written;
}
