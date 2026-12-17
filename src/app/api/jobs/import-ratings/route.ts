import { handleSchedule } from '@vercel/schedules';
import { createAdminClient } from '@/lib/supabase/admin';

// Nightly player ratings import (Vercel Schedule "import-ratings", see vercel.json).
// Private: only Vercel's scheduler can call it, so there is no secret to manage.
//
// STUB: records the run and exits. The real import (FotMob / Sofascore stats ->
// engine attributes, form, competition splits, prices) plugs in at importRatings().
export const POST = handleSchedule(async (meta) => {
  const admin = createAdminClient();

  // Runs can be delivered twice: the executionId makes the run idempotent.
  const { data: run, error } = await admin
    .from('import_runs')
    .insert({ execution_id: meta.executionId, source: 'stub' })
    .select('id')
    .single();
  if (error) {
    if (error.code === '23505') return; // already handled this execution
    throw error;
  }

  try {
    const rows = await importRatings();
    await admin.from('import_runs').update({ status: rows === 0 ? 'skipped' : 'ok', rows_upserted: rows, finished_at: new Date().toISOString() }).eq('id', run.id);
  } catch (err) {
    await admin.from('import_runs').update({ status: 'failed', error: String(err), finished_at: new Date().toISOString() }).eq('id', run.id);
    throw err;
  }
});

/** Upsert footballers from the stats source. Returns rows written. */
async function importRatings(): Promise<number> {
  // TODO: fetch stats, map to { attrs, form, splits, spells, price_m }, upsert
  // into public.footballers, and set active = false on the 'Test pool' rows.
  return 0;
}
