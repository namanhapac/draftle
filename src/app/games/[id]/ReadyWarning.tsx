'use client';
import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui';
import { StartsIn } from './StartsIn';
import { useServerOffset } from './useServerOffset';

/** What happens at the deadline: the match starts without you, is simulated, or the 1v1 is cancelled. */
export type Missed = 'starts' | 'simulated' | 'cancelled';

/** Seconds before the deadline at which the warning opens (and opens again, if it was closed). */
const WARN_AT: Record<Missed, number[]> = { starts: [300, 60], simulated: [300, 60], cancelled: [180, 60] };

/**
 * The warning a manager gets when their match is waiting on them. It covers whatever they are
 * doing, and once closed it comes back for the last minute.
 */
export function ReadyWarning({ at, missed, them, lineupSet, editing, onReady, onLineup }: {
  at: string; missed: Missed; them: string; lineupSet: boolean; editing: boolean; onReady: () => Promise<void>; onLineup: () => void;
}) {
  const offset = useServerOffset();
  const [now, setNow] = useState(() => Date.now());
  const [closed, setClosed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = (Date.parse(at) - now - offset) / 1000;
  // a second of slack: the clock starts at exactly the first mark
  const mark = WARN_AT[missed].filter((s) => left <= s + 1).pop();
  const id = `${missed}:${at}:${mark}`;
  const open = mark !== undefined && left > 0 && closed !== id;
  const close = () => setClosed(id);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setClosed(id); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, id]);
  if (!open) return null;
  const title = missed === 'cancelled' ? 'Your game is about to be cancelled' : missed === 'simulated' ? 'Your match is about to be simulated' : `${them} is ready to play`;
  return (
    <div className="modal-scrim">
      <div className="modal" role="alertdialog" aria-modal="true" aria-label={title} style={{ ['--modal-w' as string]: '480px' }}>
        <div className="sheet-head"><span className="px" style={{ fontSize: 24 }}>{title}</span></div>
        <div className="stack" style={{ padding: 24, gap: 12, alignItems: 'center', textAlign: 'center' }}>
          <span className="px" style={{ fontSize: 56, lineHeight: 1, color: 'var(--red)' }}><StartsIn at={at} /></span>
          <span style={{ fontWeight: 700 }}>
            {missed === 'cancelled' ? `If neither you nor ${them} is ready by then, this game is cancelled.`
              : missed === 'simulated' ? `Others are waiting. If neither you nor ${them} is ready by then, you get the result without playing it.`
              : 'Others are waiting. If you are not ready by then, the match starts without you.'}
          </span>
        </div>
        <div className="row" style={{ justifyContent: 'space-between', gap: 10, padding: '14px 24px', borderTop: '2px solid var(--ink)', background: 'var(--card)' }}>
          {editing || !lineupSet ? <button className="btn" onClick={close}>{editing ? 'Keep editing' : 'Not yet'}</button>
            : <button className="btn" onClick={() => { close(); onLineup(); }}><Icon name="list" size={12} /> Change lineup</button>}
          {lineupSet || editing
            ? <button className="btn primary" autoFocus disabled={busy || !lineupSet} onClick={async () => { setBusy(true); try { await onReady(); } finally { setBusy(false); close(); } }}><Icon name="ball" size={12} /> {busy ? 'Getting ready…' : 'Ready up'}</button>
            : <button className="btn primary" autoFocus onClick={() => { close(); onLineup(); }}><Icon name="shirt" size={12} /> Set lineup</button>}
        </div>
      </div>
    </div>
  );
}
