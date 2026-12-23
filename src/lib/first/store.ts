'use client';
// A visitor's first draft, kept in the browser until they keep the club.
import { useSyncExternalStore } from 'react';
import { randomDraft, type ClubDraft } from '../club-look';
import { draftOf } from './deal';
import type { CardClub, ResultCard } from './card';

/** A friend's finished draft to beat: their picks from the same cards. */
export interface Dare { code: string; club: CardClub; picks: number[] }

export interface Run {
  seed: number;
  picks: number[];
  club: ClubDraft;
  dare?: Dare;
  /** The day (UTC) when this is the daily draft. */
  daily?: string;
  /** Set once the match has been watched. */
  result: { run: string; code: string; card: ResultCard } | null;
}
const KEY = 'first-run';
let run: Run | null = null;
let read = false;
const subs = new Set<() => void>();

function load(): Run | null {
  if (!read) {
    read = true;
    try {
      const r = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Run | null;
      if (r?.club?.look) { draftOf(r.seed, r.picks, r.dare?.picks); run = r; }
    } catch { run = null; }
  }
  return run;
}
export function saveRun(r: Run) {
  read = true;
  run = r;
  try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* private mode: lasts as long as the tab */ }
  subs.forEach((f) => f());
}
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** undefined while the page is still being drawn on the server. */
export const useRun = () => useSyncExternalStore<Run | null | undefined>(sub, load, () => undefined);

/** A new draft: your club carries over to a rematch. */
export const newRun = (seed: number, picks: number[] = [], dare?: Dare): Run => ({ seed, picks, club: load()?.club ?? randomDraft(), dare, result: null });
export const newSeed = () => 1 + Math.floor(Math.random() * 999_999);
