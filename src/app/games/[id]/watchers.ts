'use client';
import { useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface Watcher { uid: string; name: string; role: 'home' | 'away' | 'spectator' }

/** Everyone with this match open, shared over a Realtime presence channel. Without `me` you only look. */
export function useWatchers(supabase: SupabaseClient, fixtureId: string, me: Watcher | null, lookOnly = false) {
  const [list, setList] = useState<Watcher[]>([]);
  const meKey = me ? `${me.uid}|${me.name}|${me.role}` : '';
  useEffect(() => {
    if (!meKey && !lookOnly) return;
    const [uid, name, role] = meKey.split('|');
    const ch = supabase.channel(`watch:${fixtureId}`, uid ? { config: { presence: { key: uid } } } : undefined);
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState<Watcher>();
      const seen = new Map<string, Watcher>();
      for (const metas of Object.values(state)) for (const w of metas) if (w.uid) seen.set(w.uid, { uid: w.uid, name: w.name, role: w.role });
      setList([...seen.values()].sort((a, b) => (a.role === 'spectator' ? 1 : 0) - (b.role === 'spectator' ? 1 : 0) || a.name.localeCompare(b.name)));
    }).subscribe((status) => {
      if (status === 'SUBSCRIBED' && uid) ch.track({ uid, name, role });
    });
    return () => { supabase.removeChannel(ch); };
  }, [supabase, fixtureId, meKey, lookOnly]);
  return list;
}

