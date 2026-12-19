'use client';
import { useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';

/** Tells the server this signed-in account is online, about once a minute
 *  while the tab is visible. Only staff can read the count. */
export function Presence() {
  useEffect(() => {
    const sb = createClient();
    let stop = false;
    const ping = async () => {
      if (stop || document.visibilityState !== 'visible') return;
      const { data } = await sb.auth.getSession();
      if (data.session) await sb.rpc('touch_presence');
    };
    ping();
    const t = setInterval(ping, 60_000);
    const vis = () => { if (document.visibilityState === 'visible') ping(); };
    document.addEventListener('visibilitychange', vis);
    return () => { stop = true; clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, []);
  return null;
}
