'use client';
import { useEffect, useSyncExternalStore } from 'react';

/** Score and minute of a live match being played, for a screen that doesn't show it. All of a page's matches are asked for together. */
export interface Score { score: [number, number]; minute: string }
let scores: Record<string, Score> = {};
const wanted = new Map<string, number>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

async function ask() {
  clearTimeout(timer);
  if (!wanted.size) return;
  if (document.visibilityState === 'visible') {
    const res = await fetch(`/api/live-scores?ids=${[...wanted.keys()].sort().join(',')}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    if (res) { scores = { ...scores, ...res }; listeners.forEach((f) => f()); }
  }
  clearTimeout(timer);
  timer = setTimeout(ask, 10_000);
}

const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export function useLiveScore(fixtureId: string | null | undefined, off = false): Score | null {
  const all = useSyncExternalStore(subscribe, () => scores, () => scores);
  const id = off ? null : fixtureId;
  useEffect(() => {
    if (!id) return;
    wanted.set(id, (wanted.get(id) ?? 0) + 1);
    clearTimeout(timer);
    timer = setTimeout(ask, 50);
    return () => { const n = (wanted.get(id) ?? 1) - 1; if (n > 0) wanted.set(id, n); else wanted.delete(id); };
  }, [id]);
  return (id && all[id]) || null;
}
