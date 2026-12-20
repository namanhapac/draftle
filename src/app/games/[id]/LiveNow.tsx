'use client';
import { useEffect } from 'react';
import Link from 'next/link';
import { Crest, Icon } from '@/components/ui';
import type { Club, Fixture, Game } from './types';

/** Shown when you try to kick off while another match in the game is still being played. */
export function LiveNowModal({ game, fixture, clubs, onClose }: { game: Game; fixture: Fixture; clubs: Map<string, Club>; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const h = clubs.get(fixture.home_club_id), a = clubs.get(fixture.away_club_id);
  return (
    <div className="modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Another match is live" style={{ ['--modal-w' as string]: '480px' }}>
        <div className="sheet-head">
          <span className="px" style={{ fontSize: 24 }}>Another match is live</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={12} /></button>
        </div>
        <div className="live-now">
          <span className="live-dot lbl">Live</span>
          <div className="live-now-teams">
            {[h, a].map((c, i) => c && (
              <span key={c.id} className="live-now-team">
                <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={56} />
                <span className="px" style={{ fontSize: 20 }}>{c.name}</span>
                {i === 0 && <span className="px live-now-v">v</span>}
              </span>
            ))}
          </div>
        </div>
        <div className="row" style={{ justifyContent: 'flex-end', gap: 12, padding: '14px 22px', borderTop: '2px solid var(--ink)', background: 'var(--card)' }}>
          <button className="btn" onClick={onClose}><Icon name="x" size={14} /> Close</button>
          <Link className="btn primary" href={`/games/${game.id}/match/${fixture.id}`}><Icon name="play" size={14} /> Watch live</Link>
        </div>
      </div>
    </div>
  );
}
