'use client';
import { useEffect, useState } from 'react';
import { holdsUpOthers, movesOnAt } from '@/lib/live-shared';
import type { LiveLite } from './types';

/**
 * Keeps a matchday going: when a live match that other managers wait for has stood still for too
 * long, asks the server to move it on. Every open screen of the game does this, so it works even
 * when the two managers of that match have gone.
 */
export function useMoveOn(gameId: string, clubs: { id: string; owner_id: string | null; is_bot: boolean }[], fixtures: { id: string; home_club_id: string; away_club_id: string }[], lives: LiveLite[], off = false) {
  const [asked, setAsked] = useState<{ next: number; n: number } | null>(null);
  const due = off ? [] : lives
    .filter((l) => { const f = fixtures.find((x) => x.id === l.fixture_id); return !!f && holdsUpOthers(clubs, f); })
    .map(movesOnAt).filter((t): t is number => t !== null);
  const next = due.length ? Math.min(...due) : null;
  const tries = asked && asked.next === next ? asked.n : 0;
  useEffect(() => {
    if (next === null) return;
    // asked again every 15 s until the match has moved: this device's clock can be ahead of the server's
    const wait = Math.max(0, next - Date.now()) + 1000 + (tries ? 15_000 : 0);
    const t = setTimeout(() => {
      fetch(`/api/games/${gameId}/move-on`, { method: 'POST' }).catch(() => {}).finally(() => setAsked({ next, n: tries + 1 }));
    }, Math.min(wait, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [gameId, next, tries]);
}
