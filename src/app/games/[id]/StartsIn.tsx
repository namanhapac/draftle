'use client';
import { useEffect, useState } from 'react';
import { useServerOffset } from './useServerOffset';

/** Time left on the server's clock, e.g. until a match goes ahead without whoever isn't ready (live_matches.starts_at). */
export function StartsIn({ at, bare }: { at: string; bare?: boolean }) {
  const offset = useServerOffset();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.ceil((Date.parse(at) - now - offset) / 1000));
  return bare ? <>{minutes(s)}</> : <b className="mono" style={{ whiteSpace: 'nowrap' }}>{minutes(s)}</b>;
}

export const minutes = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** What the clock means for the person looking at it. */
export function StartsWithout({ at, me, meReady, themReady, lineupSet, them }: { at: string; me: boolean; meReady: boolean; themReady: boolean; lineupSet: boolean; them?: string }) {
  if (!meReady && !themReady) return <span>Others are waiting. If neither {me ? 'of you' : 'manager'} is ready in <StartsIn at={at} />, the match is simulated.</span>;
  return (
    <span>
      Others are waiting, so this match starts in <StartsIn at={at} />{me && !meReady ? '. ' : ' '}
      {!me ? 'even if a manager is away.'
        : meReady ? `with or without ${them ?? 'the other manager'}.`
        : lineupSet ? 'If you’re away, your saved lineup plays.' : 'If you’re away, your best eleven is picked for you.'}
    </span>
  );
}
