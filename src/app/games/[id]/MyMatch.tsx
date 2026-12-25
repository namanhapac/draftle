'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Icon } from '@/components/ui';
import { isLive, LIVE_LITE, type LiveLite } from './types';
import { StartsIn } from './StartsIn';
import { takenTo } from './taken';
import { useMoveOn } from './useMoveOn';

interface Room {
  clubs: { id: string; owner_id: string | null; is_bot: boolean }[]; open: { id: string; home_club_id: string; away_club_id: string }[]; lives: LiveLite[];
}
interface Mine { id: string; them: string; meReady: boolean; themReady: boolean; live?: LiveLite }

/**
 * Matches of a matchday are played at the same time, so you can be watching one
 * while yours is about to start. This line keeps yours in view, and takes you
 * there once both of you are ready.
 */
export function MyMatch({ gameId, fixtureId, userId, ownPage }: { gameId: string; fixtureId: string; userId: string; ownPage: boolean }) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
  const [mine, setMine] = useState<Mine | null>(null);
  const [room, setRoom] = useState<Room>({ clubs: [], open: [], lives: [] });
  // from any match page, including the one that is standing still
  useMoveOn(gameId, room.clubs, room.open, room.lives);

  useEffect(() => {
    let asked = 0;
    const load = async () => {
      const n = ++asked;
      const [{ data: clubs }, { data: open }, { data: lives }] = await Promise.all([
        supabase.from('clubs').select('id, name, owner_id, is_bot').eq('game_id', gameId),
        supabase.from('fixtures').select('id, matchday, home_club_id, away_club_id').eq('game_id', gameId).neq('status', 'played').order('matchday'),
        supabase.from('live_matches').select(LIVE_LITE).eq('game_id', gameId),
      ]);
      if (n !== asked || !clubs || !open) return;
      setRoom({ clubs, open, lives: (lives ?? []) as LiveLite[] });
      const me = clubs.find((c) => c.owner_id === userId);
      const f = me && open.find((x) => x.home_club_id === me.id || x.away_club_id === me.id);
      if (!f || f.id === fixtureId || f.matchday !== open[0].matchday) return setMine(null);
      const home = f.home_club_id === me.id;
      const them = clubs.find((c) => c.id === (home ? f.away_club_id : f.home_club_id));
      const live = (lives as LiveLite[] | null)?.find((l) => l.fixture_id === f.id);
      setMine({
        id: f.id, them: them?.name ?? 'your opponent', live,
        meReady: !!live && (home ? live.home_ready : live.away_ready),
        themReady: !!live && !them?.is_bot && (home ? live.away_ready : live.home_ready),
      });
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

  const on = !!mine && isLive(mine.live);
  // Both ready: straight to the match, once, as the Kick-off tab does.
  const kick = on && mine.live!.phase === 'first_half' ? mine.live! : null;
  useEffect(() => {
    if (!kick || takenTo.has(kick.fixture_id) || Date.now() - Date.parse(kick.phase_at) > 30_000) return;
    takenTo.add(kick.fixture_id);
    router.push(`/games/${gameId}/match/${kick.fixture_id}`);
  }, [kick, gameId, router]);

  if (!mine || (ownPage && !on && !mine.themReady)) return null;
  const text = on ? `Your match against ${mine.them} is on`
    : mine.meReady ? `You're ready. We'll take you to your match when ${mine.them} is ready`
    : mine.themReady ? `${mine.them} is ready to play you`
    : `Your match against ${mine.them} can kick off`;
  return (
    <div className="my-match" role="status" data-on={on || (mine.themReady && !mine.meReady)}>
      <span>{text}{!on && mine.live?.starts_at && (mine.meReady || mine.themReady ? <>. It starts in <StartsIn at={mine.live.starts_at} />, ready or not.</> : <>. It is simulated in <StartsIn at={mine.live.starts_at} /> if neither of you is ready.</>)}</span>
      {on ? <Link className="btn primary small" href={`/games/${gameId}/match/${mine.id}`}><Icon name="play" size={12} /> Into your match</Link>
        : !mine.meReady && <Link className="btn dark small" href={`/games/${gameId}`}><Icon name="ball" size={12} /> Go to kick-off</Link>}
    </div>
  );
}
