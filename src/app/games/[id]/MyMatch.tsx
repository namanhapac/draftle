'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { isLive, LIVE_LITE, type LiveLite } from './types';
import { takenTo } from './taken';
import { useMoveOn } from './useMoveOn';

interface Room {
  clubs: { id: string; owner_id: string | null; is_bot: boolean }[]; open: { id: string; home_club_id: string; away_club_id: string }[]; lives: LiveLite[];
}

/**
 * Matches of a matchday are played at the same time, so you can be watching one
 * while yours is about to start. This takes you there once both of you are ready
 * (the banner says the rest), and keeps matches moving that stand still.
 */
export function MyMatch({ gameId, fixtureId, userId }: { gameId: string; fixtureId: string; userId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [mine, setMine] = useState<LiveLite | null>(null);
  const [room, setRoom] = useState<Room>({ clubs: [], open: [], lives: [] });
  // from any match page, including the one that is standing still
  useMoveOn(gameId, room.clubs, room.open, room.lives);

  useEffect(() => {
    let asked = 0;
    const load = async () => {
      const n = ++asked;
      const [{ data: clubs }, { data: open }, { data: lives }] = await Promise.all([
        supabase.from('clubs').select('id, owner_id, is_bot').eq('game_id', gameId),
        supabase.from('fixtures').select('id, matchday, home_club_id, away_club_id').eq('game_id', gameId).neq('status', 'played').order('matchday'),
        supabase.from('live_matches').select(LIVE_LITE).eq('game_id', gameId),
      ]);
      if (n !== asked || !clubs || !open) return;
      setRoom({ clubs, open, lives: (lives ?? []) as LiveLite[] });
      const me = clubs.find((c) => c.owner_id === userId);
      const f = me && open.find((x) => x.home_club_id === me.id || x.away_club_id === me.id);
      if (!f || f.id === fixtureId || f.matchday !== open[0].matchday) return setMine(null);
      setMine((lives as LiveLite[] | null)?.find((l) => l.fixture_id === f.id) ?? null);
    };
    const ch = supabase
      .channel(`mine:${fixtureId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_matches', filter: `game_id=eq.${gameId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fixtures', filter: `game_id=eq.${gameId}` }, load)
      // also the first read, and a catch-up after a dropped connection
      .subscribe((status) => { if (status === 'SUBSCRIBED') load(); });
    const onShow = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { asked = -1; supabase.removeChannel(ch); document.removeEventListener('visibilitychange', onShow); };
  }, [supabase, gameId, fixtureId, userId]);

  // Both ready: straight to the match, once, as the kick-off screen does.
  const kick = isLive(mine ?? undefined) && mine!.phase === 'first_half' ? mine : null;
  useEffect(() => {
    if (!kick || takenTo.has(kick.fixture_id) || Date.now() - Date.parse(kick.phase_at) > 30_000) return;
    takenTo.add(kick.fixture_id);
    router.push(`/games/${gameId}/match/${kick.fixture_id}`);
  }, [kick, gameId, router]);

  return null;
}
