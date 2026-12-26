import { handleSchedule } from '@vercel/schedules';
import { createAdminClient } from '@/lib/supabase/admin';
import { moveOn } from '@/lib/engine-server/live-steps';

// Every minute (Vercel Schedule "move-on", see vercel.json): carries on the live matches their
// managers have left, up to the result. Private: only Vercel's scheduler can call it.
// Runs can overlap or repeat: every step applies only to the row it read.
export const maxDuration = 300;

export const POST = handleSchedule(async (meta) => {
  // after an outage the missed runs all arrive at once: the newest one does the work
  if (Date.now() - meta.scheduledAt.getTime() > 5 * 60_000) return;
  await moveOn(createAdminClient());
});
