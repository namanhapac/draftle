'use client';
import { useContext, useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Icon } from '@/components/ui';
import { ClubEditor, useSavedClubs } from '@/components/ClubEditor';
import { asClubLook, kitColours, legacyLook, type ClubDraft } from '@/lib/club-look';
import type { Club, Game } from './types';
import { DemoMode } from './demo';

/** A panel that slides over the right of the game room. Esc or the scrim closes it, unless `firm`: then only the buttons inside it do. */
export function Sheet({ title, onClose, width = 520, firm, children }: { title: string; onClose: () => void; width?: number; firm?: boolean; children: React.ReactNode }) {
  useEffect(() => {
    if (firm) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose, firm]);
  return (
    <div className="sheet-scrim" onClick={(e) => { if (!firm && e.target === e.currentTarget) onClose(); }}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title} style={{ ['--sheet-w' as string]: `${width}px` }}>
        <div className="sheet-head">
          <span className="px" style={{ fontSize: 24 }}>{title}</span>
          {!firm && <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={12} /></button>}
        </div>
        <div style={{ padding: 24 }}>{children}</div>
      </div>
    </div>
  );
}

export function InviteSheet({ game, onClose }: { game: Game; onClose: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const link = typeof window !== 'undefined' ? `${window.location.origin}/join?code=${game.lobby_code}` : '';
  async function copy(text: string, what: string) {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(what);
    setTimeout(() => setCopied(null), 1600);
  }
  async function share() {
    if (navigator.share) await navigator.share({ title: game.name, text: `Join ${game.name} on DRAF-TLE`, url: link }).catch(() => {});
    else copy(link, 'Invite link copied');
  }
  return (
    <Sheet title="Invite friends" onClose={onClose}>
      <div className="stack" style={{ gap: 16 }}>
        <div className="panel dark" style={{ padding: 24, textAlign: 'center' }}>
          <span className="lbl" style={{ color: 'var(--muted)' }}>Code</span>
          <div className="code" style={{ fontSize: 44 }}>{game.lobby_code}</div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <button className="btn" onClick={() => copy(game.lobby_code, 'Code copied')}><Icon name="copy" size={14} /> Copy code</button>
          <button className="btn primary" onClick={share}><Icon name="share" size={14} /> Share link</button>
        </div>
      </div>
      {copied && <div className="toast" role="status">{copied}</div>}
    </Sheet>
  );
}

const draftOf = (c: Club): ClubDraft => ({
  name: c.name, short: c.short_code, nick: c.nickname ?? '', ground: c.home_ground ?? '', est: c.founded ? String(c.founded) : '',
  look: asClubLook(c.club_look) ?? legacyLook(c.primary_color, c.secondary_color),
});

/** Edit your club while you wait in the lobby. Saves straight onto your club in this game. */
export function ClubSheet({ club, onClose, onSaved }: { club: Club; onClose: () => void; onSaved: () => void }) {
  const saved = useSavedClubs(club.owner_id);
  const [d, setD] = useState<ClubDraft>(() => draftOf(club));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const ok = !!d.name.trim() && /^[A-Za-z]{3}$/.test(d.short);

  const demo = useContext(DemoMode);
  async function save() {
    if (demo) return onClose();
    setBusy(true);
    setErr(null);
    const k = kitColours(d.look);
    const yr = Number(d.est);
    const { error } = await createClient().from('clubs').update({
      name: d.name.trim(), short_code: d.short.trim().toUpperCase(), primary_color: k.primary, secondary_color: k.secondary,
      home_ground: d.ground.trim() || null, club_look: d.look, nickname: d.nick.trim() || null, founded: yr >= 1800 && yr <= 2100 ? yr : null,
    }).eq('id', club.id);
    setBusy(false);
    if (error) return setErr(error.message);
    onSaved();
    onClose();
  }

  return (
    <Sheet title="Your club" onClose={onClose} width={1180}>
      <div className="stack" style={{ gap: 24 }}>
        <ClubEditor value={d} onChange={setD} saved={saved ?? []} />
        <div className="row sheet-foot">
          {err && <span className="err" role="alert">{err}</span>}
          <button className="btn ghost" onClick={onClose}><Icon name="x" size={12} /> Cancel</button>
          <button className="btn primary large" disabled={busy || !ok} onClick={save}><Icon name="check" size={16} /> Save club</button>
        </div>
      </div>
    </Sheet>
  );
}
