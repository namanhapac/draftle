'use client';
import { useEffect, useState } from 'react';

/** Offset (ms) to add to Date.now() to get the server's clock. */
export function useServerOffset() {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    // Measured again every minute and when the tab comes back: a device clock can be
    // corrected or slept mid-match, and one bad first sample shouldn't set this screen
    // apart from the other for the whole match. Each round keeps its quickest sample.
    let gone = false;
    const measure = async () => {
      let best = Infinity, off: number | null = null;
      for (let i = 0; i < 3; i++) {
        const t0 = Date.now();
        const r = await fetch('/api/now', { cache: 'no-store' }).then((x) => x.json()).catch(() => null);
        const t1 = Date.now();
        if (r?.now && t1 - t0 < best) { best = t1 - t0; off = r.now - (t0 + t1) / 2; }
      }
      // a sample that took over 2 s to come back says little about the clock
      if (!gone && off !== null && best < 2000) setOffset((o) => (Math.abs(o - off!) < 40 ? o : off!));
    };
    measure();
    const t = setInterval(measure, 60_000);
    const onShow = () => { if (document.visibilityState === 'visible') measure(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { gone = true; clearInterval(t); document.removeEventListener('visibilitychange', onShow); };
  }, []);
  return offset;
}
