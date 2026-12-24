'use client';
import { useEffect, useState } from 'react';
import { useServerOffset } from './useServerOffset';

/** Time left until a match kicks off without whoever isn't ready (live_matches.starts_at), on the server's clock. */
export function StartsIn({ at }: { at: string }) {
  const offset = useServerOffset();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.ceil((Date.parse(at) - now - offset) / 1000));
  return <b className="mono" style={{ whiteSpace: 'nowrap' }}>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</b>;
}

/** What the clock means for the person looking at it. */
export function StartsWithout({ at, me, meReady, lineupSet, them }: { at: string; me: boolean; meReady: boolean; lineupSet: boolean; them?: string }) {
  return (
    <span>
      Others are waiting, so this match starts in <StartsIn at={at} />{me && !meReady ? '. ' : ' '}
      {!me ? 'even if a manager is away.'
        : meReady ? `with or without ${them ?? 'the other manager'}.`
        : lineupSet ? 'If you’re away, your saved lineup plays.' : 'If you’re away, your best eleven is picked for you.'}
    </span>
  );
}
