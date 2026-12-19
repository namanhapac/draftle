'use client';
import { useState } from 'react';
import { Crest, Icon } from '@/components/ui';
import { Steps } from '@/components/shell';
import { MODE_LABEL, type Club, type Game, type Manager } from './types';
import { Figurine } from '@/components/Figurine';

export function Lobby({ game, clubs, managers, userId, onStart, call }: {
  game: Game; clubs: Club[]; managers: Map<string, Manager>; userId: string; onStart: () => void;
  call: (fn: string, args: Record<string, unknown>, quiet?: boolean) => Promise<void>;
}) {
  const [copied, setCopied] = useState<string | null>(null);
  const link = typeof window !== 'undefined' ? `${window.location.origin}/join?code=${game.lobby_code}` : '';
  const isHost = game.host_id === userId;
  const ready = clubs.length >= game.min_players;

  async function copy(text: string, what: string) {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(what);
    setTimeout(() => setCopied(null), 1600);
  }
  async function share() {
    if (navigator.share) await navigator.share({ title: game.name, text: `Join ${game.name} on DRAF-TLE`, url: link }).catch(() => {});
    else copy(link, 'Invite link copied');
  }

  const seats = Math.max(game.min_players, Math.min(game.max_players, clubs.length + 1));
  const sorted = [...clubs].sort((a, b) => Number(b.owner_id === game.host_id) - Number(a.owner_id === game.host_id) || Number(a.is_bot) - Number(b.is_bot));
  const full = clubs.length >= game.max_players;

  return (
    <div className="page">
      <Steps at={3} />
      <div className="grid-main">
        <div className="stack" style={{ gap: 24 }}>
          <div className="stack" style={{ gap: 16 }}>
            <h1 className="title">{game.name}</h1>
            <div className="row" style={{ gap: 16 }}>
              <span className="code-chip">
                <span className="lbl" style={{ color: 'var(--muted)' }}>Code</span>
                <span className="px" style={{ fontSize: 30, letterSpacing: '.06em' }}>{game.lobby_code}</span>
              </span>
              <button className="btn" onClick={() => copy(game.lobby_code, 'Code copied')}><Icon name="copy" /> Copy</button>
              <button className="btn" onClick={share}><Icon name="share" /> Share invite</button>
            </div>
          </div>

          <section className="panel shadow" aria-label="Managers">
            <div className="panel-head">
              <span className="lbl">Managers</span>
              <span className="px" style={{ fontSize: 18 }}>{clubs.length}/{game.max_players}</span>
            </div>
            {sorted.map((c) => (
              <div key={c.id} className="row" style={{ padding: '14px 18px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap' }}>
                <Figurine look={managers.get(c.id)?.look} size={48} label={managers.get(c.id)?.name} />
                <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={30} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>{c.name} <span className="mono muted" style={{ fontSize: 12 }}>{c.short_code}</span></div>
                  <div className="muted" style={{ fontSize: 13 }}>{managers.get(c.id)?.name ?? 'Manager'}{c.owner_id === userId ? ' (you)' : ''}</div>
                </div>
                {c.owner_id === game.host_id && <span className="tag">Host</span>}
                {c.is_bot && <span className="tag line" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="bot" size={10} /> Bot</span>}
                {c.is_bot && isHost ? (
                  <button className="btn small" onClick={() => call('remove_bot', { p_club_id: c.id })} aria-label={`Remove ${c.name}`}><Icon name="x" size={10} /> Remove</button>
                ) : (
                  <span className="tag MID" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="check" size={10} /> In</span>
                )}
              </div>
            ))}
            {Array.from({ length: Math.max(0, seats - clubs.length) }, (_, i) => (
              <div key={i} className="row" style={{ padding: '14px 18px', borderBottom: '2px solid var(--ground-2)', color: 'var(--ink-2)' }}>
                <span style={{ width: 48, height: 48, border: '2px dashed var(--ink-2)', borderRadius: 4, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="user" size={14} />
                </span>
                <span className="lbl" style={{ flex: 1 }}>Open seat</span>
                {isHost && i === 0 && !full && <button className="btn small" onClick={() => call('add_bot', { p_game_id: game.id })}><Icon name="bot" size={12} /> Add bot</button>}
              </div>
            ))}
          </section>
        </div>

        <aside className="stack" style={{ gap: 20 }}>
          <section className="panel" aria-label="Settings">
            <div className="panel-head"><span className="lbl">Settings</span></div>
            {[
              ['Mode', MODE_LABEL[game.mode]],
              ['Budget', `£${game.budget_m}M`],
              ['Squad', `${game.squad_size} players`],
              ['Draft', 'Snake'],
              ['Pick timer', `${game.pick_seconds}s`],
              ['Managers', `${game.min_players}–${game.max_players}`],
            ].map(([k, v]) => (
              <div key={k} className="row" style={{ justifyContent: 'space-between', padding: '12px 18px', borderBottom: '2px solid var(--ground-2)' }}>
                <span className="lbl">{k}</span>
                <span style={{ fontWeight: 700 }}>{v}</span>
              </div>
            ))}
          </section>
          {isHost ? (
            <button className="btn primary large full" disabled={!ready} onClick={onStart}>
              <Icon name="play" /> {ready ? 'Start draft' : `Need ${game.min_players - clubs.length} more`}
            </button>
          ) : (
            <div className="btn full" aria-disabled="true"><Icon name="clock" /> Waiting for host</div>
          )}
        </aside>
      </div>
      {copied && <div className="toast" role="status">{copied}</div>}
    </div>
  );
}
