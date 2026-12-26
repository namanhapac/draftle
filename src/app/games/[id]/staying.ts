import { useEffect, useRef } from 'react';
import { isLive, type Fixture, type Game, type LiveLite } from './types';

/** My next match hasn't kicked off and I'm waiting for it: always in a quick game, and in a season once I'm ready. */
export function waitingToPlay(game: Game, clubId: string, fixtures: Fixture[], lives: LiveLite[]) {
  if (game.status !== 'in_season') return false;
  const next = fixtures.find((f) => f.status !== 'played' && (f.home_club_id === clubId || f.away_club_id === clubId));
  if (!next) return false;
  const lv = lives.find((l) => l.fixture_id === next.id);
  if (isLive(lv) || lv?.phase === 'done') return false;
  return game.mode === 'quick' || !!(lv && (next.home_club_id === clubId ? lv.home_ready : lv.away_ready));
}

/** My match is being played. */
export function myMatchOn(game: Game, clubId: string, fixtures: Fixture[], lives: LiveLite[]) {
  if (game.status !== 'in_season') return undefined;
  return fixtures.find((f) => f.status !== 'played' && (f.home_club_id === clubId || f.away_club_id === clubId) && isLive(lives.find((l) => l.fixture_id === f.id)));
}

/** While `on`, the browser's Back stays on this page and calls `onBack` instead.
 *  An extra history entry for this page sits on top; Back uses it up, and it is put back.
 *  Once off, that entry goes, so the next Back really leaves. `on` is null until it is known. */
export function useStayOnBack(on: boolean | null, onBack: () => void) {
  const cb = useRef(onBack);
  useEffect(() => { cb.current = onBack; });
  useEffect(() => {
    if (on === false && window.history.state?.held) window.history.back();
    if (!on) return;
    const here = window.location.pathname;
    const hold = () => { if (!window.history.state?.held) window.history.pushState({ held: true }, '', window.location.href); };
    hold();
    const back = () => {
      if (window.location.pathname !== here || window.history.state?.held) return;
      hold();
      cb.current();
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, [on]);
}
