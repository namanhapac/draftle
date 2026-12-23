'use client';
import { useEffect, useRef, useState } from 'react';
import { Crest, Icon, PlayerFace, PosTag, lineOf } from '@/components/ui';
import { Figurine } from '@/components/Figurine';
import { portraitUrl } from '@/lib/portraits';
import { FORMATIONS, slotLabel, slotRating, xiRating as xiRatingOf } from '@/lib/engine/formations';
import { normalizeLineup, pitchSpots } from './LineupEditor';
import type { Club, Footballer, Manager, Pick, SquadPlayer } from './types';

const ORDER = { GK: 0, DEF: 1, MID: 2, FWD: 3 } as const;

/** Club name as a dropdown: your club first, then everyone else's. */
export function ClubSwitcher({ clubs, current, myClubId, managers, onPick }: {
  clubs: Club[]; current: Club; myClubId?: string; managers: Map<string, Manager>; onPick: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', esc); };
  }, [open]);
  const order = [...clubs].sort((a, b) => Number(b.id === myClubId) - Number(a.id === myClubId) || (a.draft_position ?? 0) - (b.draft_position ?? 0));
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="club-switch" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Crest primary={current.primary_color} secondary={current.secondary_color} look={current.club_look} size={40} />
        <span className="px" style={{ fontSize: 34, lineHeight: 1 }}>{current.name}</span>
        <span className="club-switch-caret"><Icon name="down" size={12} /></span>
      </button>
      {open && (
        <div className="club-menu" role="listbox" aria-label="Squads">
          {order.map((c) => (
            <button key={c.id} role="option" aria-selected={c.id === current.id} onClick={() => { setOpen(false); onPick(c.id); }}>
              <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={22} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ fontWeight: 700, display: 'block' }}>{c.name}</span>
                <span className="muted" style={{ fontSize: 12 }}>{managers.get(c.id)?.name ?? 'Manager'}</span>
              </span>
              {c.id === myClubId && <span className="tag" style={{ background: 'var(--red)', color: 'var(--on-red)' }}>You</span>}
              {c.id === current.id && <Icon name="check" size={12} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const toSquad = (f: Footballer): SquadPlayer => ({
  id: f.id, name: f.name, short_name: f.short_name, nation: f.nation, roles: f.roles,
  attrs: f.attrs ?? { attacking: 10, creativity: 10, defending: 10, physical: 10, mental: 10, goalkeeping: f.roles[0] === 'GK' ? 14 : 2 },
  overall: f.overall, kit_number: null,
});

/** Someone else's squad, read-only: formation, who plays where, and the rest of the squad. */
export function OtherSquad({ club, picks, byId, manager }: { club: Club; picks: Pick[]; byId: Map<string, Footballer>; manager?: Manager }) {
  const players = picks.filter((p) => p.club_id === club.id).map((p) => byId.get(p.footballer_id)).filter(Boolean) as Footballer[];
  const squad = players.map(toSquad);
  const enough = squad.length >= 11;
  const lineup = enough ? normalizeLineup(squad, { formation: club.formation, xi: club.starting_xi }) : null;
  const slots = lineup ? FORMATIONS[lineup.formation] : [];
  const spots = lineup ? pitchSpots(lineup.formation) : [];
  const onPitch = new Set(lineup?.xi ?? []);
  const rest = players
    .filter((f) => !onPitch.has(f.id))
    .sort((a, b) => ORDER[lineOf(a.roles[0])] - ORDER[lineOf(b.roles[0])] || (b.overall ?? 0) - (a.overall ?? 0));
  const xiRating = lineup ? xiRatingOf(lineup.formation, lineup.xi, (id) => byId.get(id)) : null;

  return (
    <div className="squad-view">
      <div className="stack" style={{ gap: 16 }}>
        <section className="panel">
          <div className="panel-head">
            <span className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
              <Figurine look={manager?.look} size={28} label={manager?.name} />
              <span style={{ fontWeight: 700 }}>{manager?.name ?? 'Manager'}</span>
            </span>
            <span className="row" style={{ gap: 16, flexWrap: 'nowrap' }}>
              {lineup && <span className="row" style={{ gap: 6 }}><span className="lbl">Formation</span><span className="px" style={{ fontSize: 20 }}>{lineup.formation}</span></span>}
              {xiRating != null && <span className="row" style={{ gap: 6 }}><span className="lbl">XI rating</span><span className="px" style={{ fontSize: 20 }}>{xiRating}</span></span>}
            </span>
          </div>
        </section>
        {lineup ? (
          <div className="lineup-pitch" role="group" aria-label={`${club.name} lineup`}>
            <svg viewBox="0 0 68 80" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} aria-hidden="true">
              <g fill="none" stroke="#FFF7E8" strokeOpacity=".55" strokeWidth=".35">
                <rect x="2" y="2" width="64" height="76" />
                <circle cx="34" cy="2" r="9" />
                <rect x="14" y="62" width="40" height="16" />
                <rect x="24.5" y="72.5" width="19" height="5.5" />
              </g>
            </svg>
            {lineup.xi.map((id, i) => {
              const f = byId.get(id);
              const s = slots[i];
              return (
                <div key={i} className="lineup-spot" style={{ left: `${spots[i].x}%`, top: `${spots[i].y}%`, cursor: 'default' }}>
                  <span className="lineup-dot" style={{ background: s.role === 'GK' ? 'var(--gold)' : club.primary_color, border: '3px solid var(--ink)', boxShadow: '2px 2px 0 var(--ink)' }}>
                    {f ? f.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() : '?'}
                  </span>
                  <span className="lineup-name">{f?.short_name ?? '–'}</span>
                  <span className="mono lineup-role" style={{ color: '#FFF7E8' }}>{slotLabel(s)}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty">{squad.length}/11 players</div>
        )}
      </div>

      <section className="panel" aria-label="Squad" style={{ alignSelf: 'start' }}>
        {lineup && (
          <>
            <div className="panel-head"><span className="lbl">Starting XI</span></div>
            {lineup.xi.map((id, i) => <SquadRow key={id} f={byId.get(id)} tag={slotLabel(slots[i])} line={lineOf(slots[i].role)} role={slots[i].role} />)}
          </>
        )}
        <div className="panel-head" style={{ borderTop: lineup ? '2px solid var(--ink)' : undefined }}><span className="lbl">{lineup ? 'Bench' : 'Squad'}</span></div>
        {rest.map((f) => <SquadRow key={f.id} f={f} />)}
        {!rest.length && <div className="pad"><div className="empty">No one</div></div>}
      </section>
    </div>
  );
}

function SquadRow({ f, tag, line, role }: { f?: Footballer; tag?: string; line?: string; role?: string }) {
  if (!f) return null;
  const now = role && f.overall != null ? slotRating(f.overall, f.roles, role) : f.overall;
  const down = now != null && f.overall != null && now < f.overall;
  return (
    <div className="row" style={{ padding: '8px 16px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap', gap: 10 }}>
      {tag ? <span className={`tag ${line}`} style={{ minWidth: 44, textAlign: 'center' }}>{tag}</span> : <PosTag role={f.roles[0]} />}
      <PlayerFace id={f.id} name={f.name} role={f.roles[0]} portrait={portraitUrl(f.id)} size={28} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ fontWeight: 700, display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{f.name}</span>
        <span className="mono muted" style={{ fontSize: 11 }}>{f.roles.join(' ')}</span>
      </span>
      <span className="px" style={{ fontSize: 18, color: down ? '#a8700c' : undefined }} title={down ? `${f.overall} in his own position` : undefined}>{now}</span>
    </div>
  );
}
