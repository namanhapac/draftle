'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import type { Club, Game } from './types';

/** Playing a finished game again: the same clubs, a new draft.
 *  `asked` is true when another manager is already waiting in its lobby. */
export function useRematch(game: Game | null, clubs: Club[], userId: string, off = false) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<string | null>(null);
  const can = !!game && game.status === 'finished' && clubs.some((c) => c.owner_id === userId);
  const id = game?.id;
  const next = can ? game.rematch_id ?? null : null;

  useEffect(() => {
    if (!next || off) return;
    let on = true;
    supabase.rpc('open_rematches').then(({ data }) => { if (on) setWaiting(((data ?? []) as string[]).includes(id!) ? next : null); });
    return () => { on = false; };
  }, [supabase, next, id, off]);

  async function go() {
    if (!game || off) return;
    setBusy(true);
    setError(null);
    const { data, error: e } = await supabase.rpc('rematch', { p_game_id: game.id });
    if (e || !data) { setBusy(false); return setError(e?.message ?? 'Could not start the new game'); }
    router.push(`/games/${(data as { id: string }).id}`);
  }

  return { can, asked: !!next && waiting === next, busy, error, go };
}
