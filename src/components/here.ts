'use client';
import { useEffect, useSyncExternalStore } from 'react';

/** What the page on screen already shows, so the banner doesn't: one game's next step, or everything during your own match. */
export interface Here { game: string | null; hush: boolean }
const NONE: Here = { game: null, hush: false };
let here = NONE;
const listeners = new Set<() => void>();
const set = (h: Here) => { here = h; listeners.forEach((f) => f()); };

export function useHere(game: string | null, hush = false) {
  useEffect(() => {
    const h = { game, hush };
    set(h);
    return () => { if (here === h) set(NONE); };
  }, [game, hush]);
}
export const useHereNow = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => here, () => NONE);

/** Sent when the banner's button leads to the page you are on: the game room goes to its kick-off. */
export const TO_KICKOFF = 'draftle:kick-off';
