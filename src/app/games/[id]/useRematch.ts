'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import type { Club, Game } from './types';

/** A rematch of a finished quick game: the same clubs, a new draft.
 *  `asked` is true when the other manager is already waiting in it. */
export function useRematch(game: Game | null, clubs: Club[], userId: string, off = false) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joined, setJoined] = useState<{ id: string; mine: boolean } | null>(null);
  const can = !!game && game.mode === 'quick' && game.status === 'finished' && clubs.some((c) => c.owner_id === userId);
  const next = can ? game.rematch_id ?? null : null;

  // you can only read games you are in: that is how your own rematch is told from theirs
  useEffect(() => {
    if (!next || off) return;
    let on = true;
    supabase.from('games').select('id').eq('id', next).maybeSingle().then(({ data }) => { if (on) setJoined({ id: next, mine: !!data }); });
    return () => { on = false; };
  }, [supabase, next, off]);

  async function go() {
    if (!game || off) return;
    setBusy(true);
    setError(null);
    const { data, error: e } = await supabase.rpc('rematch', { p_game_id: game.id });
    if (e || !data) { setBusy(false); return setError(e?.message ?? 'Could not start the rematch'); }
    router.push(`/games/${(data as { id: string }).id}`);
  }

  return { can, asked: !!next && joined?.id === next && !joined.mine, busy, error, go };
}
