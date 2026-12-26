'use client';
import { useEffect, useSyncExternalStore } from 'react';
import { createClient } from '@/lib/supabase/client';
import type { ActiveGames } from '@/lib/next-steps';

// Your unfinished games, read once for the whole page: the banner and home share it.
// Asked again every few seconds while a game is going on, and rarely when none is.

export interface Active { userId: string; data: ActiveGames }
let value: Active | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let asked = 0;
const listeners = new Set<() => void>();

async function read() {
  clearTimeout(timer);
  const n = ++asked;
  let wait = 60_000;
  try {
    if (document.visibilityState === 'visible') {
      const sb = createClient();
      const { data: s } = await sb.auth.getSession();
      if (!s.session) { if (n === asked && value) { value = null; listeners.forEach((f) => f()); } }
      else {
        const { data } = await sb.rpc('active_games');
        if (n !== asked) return;
        if (data) { value = { userId: s.session.user.id, data: data as ActiveGames }; listeners.forEach((f) => f()); }
        const games = value?.data.games ?? [];
        wait = games.some((g) => g.status !== 'lobby') ? 8_000 : games.length ? 15_000 : 60_000;
      }
    }
  } catch { wait = 15_000; }
  if (n === asked && listeners.size) { clearTimeout(timer); timer = setTimeout(read, wait); }
}

const onShow = () => { if (document.visibilityState === 'visible') read(); };
function subscribe(f: () => void) {
  if (!listeners.size) document.addEventListener('visibilitychange', onShow);
  listeners.add(f);
  return () => {
    listeners.delete(f);
    if (!listeners.size) { clearTimeout(timer); document.removeEventListener('visibilitychange', onShow); }
  };
}

/** Null until read, and when signed out. Read again whenever `key` changes (the page you are on). */
export function useActiveGames(key: string): Active | null {
  const v = useSyncExternalStore(subscribe, () => value, () => null);
  useEffect(() => { read(); }, [key]);
  return v;
}
