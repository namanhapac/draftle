'use client';
import { useMemo, useState } from 'react';
import { FORMATIONS, roleFit, roleOffset, slotBaseY, slotLabel, slotRating, xiRating } from '@/lib/engine/formations';
import { DUTY_BY_KEY, dutiesFor, dutySuit, validDuty } from '@/lib/engine/duties';
import { autoXI, TACTIC_OPTIONS, toPlayer } from '@/lib/engine-server/sheet';
import type { Slot } from '@/lib/engine/types';
import { Icon, initials, lineOf, PlayerFace, PosTag } from '@/components/ui';
import { portraitUrl } from '@/lib/portraits';
import type { SquadPlayer } from './types';

// The team-management editor: formation, starting XI on a pitch, a role for
// every starter, mentality and team instructions. It only edits a value; the
// caller decides how to save it (the Set lineup page writes the club row, the
// half-time screen applies it to a live match).

export interface LineupValue {
  formation: string;
  xi: string[]; // player ids, same order as FORMATIONS[formation]
  roles: string[]; // duty keys, same order as xi
  mentality: string;
  tactics: Record<string, string>;
}

export const MENTALITIES = ['defensive', 'balanced', 'attacking'];
const TACTIC_LABEL: Record<string, string> = { pressing: 'Pressing', tempo: 'Tempo', width: 'Width', line: 'Defensive line' };
const LINE_NAME = { GK: 'Goalkeeper', DEF: 'Defence', MID: 'Midfield', FWD: 'Attack' } as const;
const GROUPS = ['GK', 'DEF', 'MID', 'FWD'] as const;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
const groupOfSlot = (s: Slot) => (s.line === 'ATT' ? 'FWD' : s.line);

/** Where each slot sits on a vertical pitch, in percent (attacking upwards). */
export function pitchSpots(formation: string): { x: number; y: number }[] {
  const slots = FORMATIONS[formation];
  const ys = slotBaseY(formation);
  return slots.map((s, i) => {
    if (s.role === 'GK') return { x: 50, y: 90 };
    // the engine pushes full backs a few metres up; draw a flat back line
    const d = s.line === 'DEF' && s.depth === undefined ? roleOffset(s) * 0.3 : roleOffset(s);
    return { x: 6 + (ys[i] / 68) * 88, y: 75 - d * 1.48 };
  });
}

/** Fill a value in from whatever was saved, fixing anything that no longer fits. */
export function normalizeLineup(squad: SquadPlayer[], v: Partial<LineupValue> & { formation?: string }): LineupValue {
  const players = squad.map((s) => toPlayer({ ...s, form: 0, splits: null, spells: [] }));
  const ids = new Set(squad.map((s) => s.id));
  const formation = v.formation && FORMATIONS[v.formation] ? v.formation : '4-3-3';
  const ok = v.xi?.length === 11 && v.xi.every((id) => ids.has(id)) && new Set(v.xi).size === 11;
  const xi = ok ? v.xi! : autoXI(players, formation);
  const slots = FORMATIONS[formation];
  return {
    formation,
    xi,
    roles: slots.map((s, i) => validDuty(s, ok ? v.roles?.[i] : null)),
    mentality: v.mentality && MENTALITIES.includes(v.mentality) ? v.mentality : 'balanced',
    tactics: { pressing: 'mid', tempo: 'normal', width: 'normal', line: 'normal', ...(v.tactics ?? {}) },
  };
}

function MiniFormation({ formation, size = 44 }: { formation: string; size?: number }) {
  const spots = pitchSpots(formation);
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
      {spots.map((p, i) => <rect key={i} x={p.x - 5} y={p.y - 5} width="10" height="10" fill="currentColor" />)}
    </svg>
  );
}

/** The number beside a starter: what he plays at in this slot, in gold when that's below his own rating. */
function Rating({ overall, now }: { overall: number | null; now: number }) {
  const down = overall != null && now < overall;
  return (
    <span className="px" style={{ fontSize: 18, width: 26, textAlign: 'right', color: down ? '#a8700c' : undefined }}
      title={down ? `${overall} in his own position` : undefined} aria-label={down ? `${now}, ${overall} in his own position` : undefined}>
      {down ? now : overall}
    </span>
  );
}

type Drag = { id: string; from: 'pitch' | 'list' } | null;

export function LineupEditor({
  squad, value, onChange, readOnly, locked = [], maxSubs, baseXI, kitColor,
}: {
  squad: SquadPlayer[];
  value: LineupValue;
  onChange: (v: LineupValue) => void;
  readOnly?: boolean;
  /** Players who can't be picked (subbed off, sent off, injured). */
  locked?: string[];
  /** At most this many players outside baseXI may be in the XI (subs left at half-time). */
  maxSubs?: number;
  baseXI?: string[];
  kitColor: string;
}) {
  const players = useMemo(() => squad.map((s) => toPlayer({ ...s, form: 0, splits: null, spells: [] })), [squad]);
  const byId = useMemo(() => new Map(squad.map((s) => [s.id, s])), [squad]);
  const lockedSet = useMemo(() => new Set(locked), [locked]);
  const [sel, setSel] = useState<string | null>(null); // click-to-swap fallback (touch)
  const [drag, setDrag] = useState<Drag>(null);
  const [over, setOver] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  const { formation, xi, roles } = value;
  const slots = FORMATIONS[formation];
  const spots = useMemo(() => pitchSpots(formation), [formation]);
  const onPitch = new Set(xi);

  function commit(next: Partial<LineupValue>) {
    if (readOnly) return;
    const v = { ...value, ...next };
    if (maxSubs !== undefined && baseXI) {
      const entered = v.xi.filter((id) => !baseXI.includes(id)).length;
      if (entered > maxSubs) {
        setNote(maxSubs === 0 ? 'No substitutions left' : `Only ${maxSubs} substitution${maxSubs === 1 ? '' : 's'} left`);
        return;
      }
    }
    setNote(null);
    onChange(v);
  }

  /** Put player `a` where `b` is (both can be on the pitch, on the bench, or one of each). */
  function swap(a: string, b: string) {
    if (a === b) return;
    const ia = xi.indexOf(a);
    const ib = xi.indexOf(b);
    if (ia < 0 && ib < 0) return; // two subs: nothing to do
    if ((ia < 0 && lockedSet.has(a)) || (ib < 0 && lockedSet.has(b))) return;
    const nx = [...xi];
    const nr = [...roles];
    if (ia >= 0 && ib >= 0) {
      // both starters: they swap places and take their roles with them if they fit
      nx[ia] = b; nx[ib] = a;
      nr[ia] = validDuty(slots[ia], roles[ib]);
      nr[ib] = validDuty(slots[ib], roles[ia]);
    } else if (ib >= 0) {
      nx[ib] = a; // a comes on in b's slot and role
    } else {
      nx[ia] = b;
    }
    commit({ xi: nx, roles: nr });
  }

  function setFormation(f: string) {
    // keep the same eleven, re-seated in the new shape
    const mine = players.filter((p) => onPitch.has(p.id));
    const nx = autoXI(mine, f);
    const oldRole = new Map(xi.map((id, i) => [id, roles[i]]));
    commit({ formation: f, xi: nx, roles: FORMATIONS[f].map((s, i) => validDuty(s, oldRole.get(nx[i]))) });
    setSel(null);
  }

  function autoPick() {
    const pool = players.filter((p) => !lockedSet.has(p.id) || onPitch.has(p.id));
    const nx = autoXI(pool, formation);
    const oldRole = new Map(xi.map((id, i) => [id, roles[i]]));
    commit({ xi: nx, roles: slots.map((s, i) => validDuty(s, oldRole.get(nx[i]))) });
  }

  function tap(id: string) {
    if (readOnly) return;
    if (!sel) return setSel(id);
    if (sel !== id) swap(sel, id);
    setSel(null);
  }

  // drag and drop (mouse); tapping two players does the same on touch screens
  const dragProps = (id: string, from: 'pitch' | 'list') =>
    readOnly || (lockedSet.has(id) && !onPitch.has(id))
      ? {}
      : {
          draggable: true,
          onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; setDrag({ id, from }); setSel(null); },
          onDragEnd: () => { setDrag(null); setOver(null); },
        };
  const dropProps = (targetId: string) =>
    readOnly
      ? {}
      : {
          onDragOver: (e: React.DragEvent) => {
            if (!drag || drag.id === targetId) return;
            // a sub can't be dropped on another sub
            if (!onPitch.has(drag.id) && !onPitch.has(targetId)) return;
            e.preventDefault();
            setOver(targetId);
          },
          onDragLeave: () => setOver((o) => (o === targetId ? null : o)),
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            const id = e.dataTransfer.getData('text/plain') || drag?.id;
            if (id) swap(id, targetId);
            setDrag(null); setOver(null);
          },
        };

  const avg = xiRating(formation, xi, (id) => byId.get(id));
  const xiRows = GROUPS.map((g) => ({ g, rows: slots.map((s, i) => ({ s, i })).filter(({ s }) => groupOfSlot(s) === g) }));
  const bench = squad.filter((p) => !onPitch.has(p.id));
  const benchGroups = GROUPS.map((g) => ({
    g, rows: bench.filter((p) => lineOf(p.roles[0]) === g).sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0)),
  })).filter((x) => x.rows.length);
  const selSlot = sel ? xi.indexOf(sel) : -1;
  const target = drag && onPitch.has(drag.id) ? xi.indexOf(drag.id) : selSlot;
  const fitFor = (p: SquadPlayer) => (target >= 0 ? roleFit(p.roles, slots[target].role) : 1);

  return (
    <div className="stack" style={{ gap: 20 }}>
      <section className="panel game-plan" aria-label="Game plan">
        <button className="plan-shape" onClick={() => setPicking(true)} disabled={readOnly} aria-haspopup="dialog">
          <span className="plan-mini"><MiniFormation formation={formation} size={52} /></span>
          <span className="stack" style={{ gap: 4, alignItems: 'flex-start' }}>
            <span className="lbl">Formation</span>
            <span className="px" style={{ fontSize: 26, lineHeight: 1 }}>{formation}</span>
            <span className="lbl" style={{ color: 'var(--ink)' }}>{cap(value.mentality)}</span>
          </span>
          {!readOnly && <span className="plan-caret"><Icon name="edit" size={14} /></span>}
        </button>
        <div className="plan-tactics">
          {Object.entries(TACTIC_OPTIONS).map(([k, opts]) => (
            <div key={k} className="stack" style={{ gap: 6 }}>
              <span className="lbl">{TACTIC_LABEL[k] ?? k}</span>
              <div className="seg" role="group" aria-label={TACTIC_LABEL[k] ?? k}>
                {opts.map((o) => (
                  <button key={o} aria-pressed={value.tactics[k] === o} disabled={readOnly} style={{ minHeight: 36, padding: '6px 8px', fontSize: 13 }} onClick={() => commit({ tactics: { ...value.tactics, [k]: o } })}>{cap(o)}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="plan-rating">
          <span className="lbl">XI rating</span>
          <span className="px" style={{ fontSize: 34, lineHeight: 1 }}>{avg}</span>
        </div>
      </section>

      {picking && (
        <div className="modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) setPicking(false); }}>
          <div className="modal" role="dialog" aria-modal="true" aria-label="Formation and mentality" style={{ ['--modal-w' as string]: '820px' }}>
            <div className="sheet-head">
              <span className="px" style={{ fontSize: 24 }}>Formation and mentality</span>
              <button className="icon-btn" onClick={() => setPicking(false)} aria-label="Close"><Icon name="x" size={12} /></button>
            </div>
            <div className="stack" style={{ gap: 20, padding: 24, overflowY: 'auto' }}>
              <div className="formation-grid">
                {Object.keys(FORMATIONS).map((f) => (
                  <button key={f} aria-pressed={formation === f} onClick={() => setFormation(f)}>
                    <MiniFormation formation={f} size={56} />
                    <span>{f}</span>
                  </button>
                ))}
              </div>
              <div className="stack" style={{ gap: 8 }}>
                <span className="lbl">Mentality</span>
                <div className="seg" role="group" aria-label="Mentality">
                  {MENTALITIES.map((m) => (
                    <button key={m} aria-pressed={value.mentality === m} onClick={() => commit({ mentality: m })}>{cap(m)}</button>
                  ))}
                </div>
              </div>
              <button className="btn primary large full" onClick={() => setPicking(false)}><Icon name="check" /> Done</button>
            </div>
          </div>
        </div>
      )}

    <div className="lineup-grid">
      <div className="lineup-left">
        <div role="group" aria-label="Pitch" className="lineup-pitch">
          <svg viewBox="0 0 68 80" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} aria-hidden="true">
            <g fill="none" stroke="#FFF7E8" strokeOpacity=".55" strokeWidth=".35">
              <rect x="2" y="2" width="64" height="76" />
              <circle cx="34" cy="2" r="9" />
              <rect x="14" y="62" width="40" height="16" />
              <rect x="24.5" y="72.5" width="19" height="5.5" />
            </g>
          </svg>
          {xi.map((id, i) => {
            const p = byId.get(id);
            const s = slots[i];
            const fit = p ? roleFit(p.roles, s.role) : 1;
            const isSel = sel === id;
            const isOver = over === id;
            const duty = DUTY_BY_KEY.get(roles[i]);
            return (
              <button
                key={i}
                className="lineup-spot"
                data-over={isOver || undefined}
                data-drag={drag?.id === id || undefined}
                onClick={() => tap(id)}
                aria-pressed={isSel}
                aria-label={`${slotLabel(s)} ${duty?.name ?? ''}: ${p?.name ?? 'empty'}`}
                style={{ left: `${spots[i].x}%`, top: `${spots[i].y}%`, cursor: readOnly ? 'default' : 'grab' }}
                {...dragProps(id, 'pitch')}
                {...dropProps(id)}
              >
                <span
                  className="lineup-dot"
                  style={{
                    background: s.role === 'GK' ? 'var(--gold)' : kitColor,
                    border: `3px solid ${isSel || isOver ? 'var(--red-l)' : fit < 0.9 ? 'var(--gold)' : 'var(--ink)'}`,
                    boxShadow: isSel || isOver ? '0 0 0 3px #FFF7E8' : '2px 2px 0 var(--ink)',
                  }}
                >
                  {p?.kit_number ?? (p ? initials(p.name) : '?')}
                </span>
                <span className="lineup-name">{p?.short_name ?? '–'}</span>
                <span className="mono lineup-role" style={{ color: fit < 0.9 ? 'var(--gold)' : '#FFF7E8' }}>
                  {slotLabel(s)} · {duty?.short ?? ''}
                </span>
              </button>
            );
          })}
        </div>

      </div>

      <aside className="lineup-aside">
        <section className="panel shadow lineup-squad" aria-label="Squad">
          <div className="panel-head" style={{ padding: '10px 16px' }}>
            <span className="lbl">{sel ? `Swap ${byId.get(sel)?.short_name ?? ''}` : 'Starting XI'}</span>
            {sel ? (
              <button className="btn ghost small" onClick={() => setSel(null)}><Icon name="x" size={10} /> Cancel</button>
            ) : !readOnly ? (
              <button className="btn small" onClick={autoPick}><Icon name="bolt" size={12} /> Auto pick</button>
            ) : null}
          </div>
          <div className="lineup-list">
            {xiRows.map(({ g, rows }) => (
              <div key={g} role="group" aria-label={LINE_NAME[g]}>
                {rows.map(({ s, i }) => {
                  const id = xi[i];
                  const p = byId.get(id);
                  if (!p) return null;
                  const fit = roleFit(p.roles, s.role);
                  const opts = dutiesFor(s);
                  const best = opts.reduce((b, d) => (dutySuit(p.attrs, d.key) > dutySuit(p.attrs, b.key) ? d : b), opts[0]);
                  return (
                    <div
                      key={i}
                      className="lineup-row xi"
                      data-over={over === id || undefined}
                      data-sel={sel === id || undefined}
                      data-group={g}
                      onClick={() => tap(id)}
                      {...dragProps(id, 'list')}
                      {...dropProps(id)}
                    >
                      {!readOnly && <Icon name="grip" size={14} color="var(--ink-2)" />}
                      <span className={`tag ${g}`} style={{ minWidth: 44, textAlign: 'center' }}>{slotLabel(s)}</span>
                      <PlayerFace id={p.id} name={p.name} role={p.roles[0]} portrait={portraitUrl(p.id)} size={32} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span className="lineup-pname">{p.name}</span>
                        <span className="mono muted" style={{ fontSize: 11, color: fit < 0.9 ? 'var(--gold)' : undefined }}>{p.roles.join(' ')}</span>
                      </span>
                      <select
                        className="role-select"
                        aria-label={`Role for ${p.name}`}
                        value={roles[i]}
                        disabled={readOnly}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => { const nr = [...roles]; nr[i] = e.target.value; commit({ roles: nr }); }}
                      >
                        {opts.map((d) => <option key={d.key} value={d.key}>{d.name}{d === best ? ' ★' : ''}</option>)}
                      </select>
                      <Rating overall={p.overall} now={slotRating(p.overall ?? 0, p.roles, s.role)} />
                    </div>
                  );
                })}
              </div>
            ))}
            <div className="lineup-sep lbl">Bench</div>
            {benchGroups.map(({ g, rows }) => (
              <div key={g} role="group" aria-label={`Bench ${LINE_NAME[g]}`}>
                {rows.map((p) => {
                  const off = lockedSet.has(p.id);
                  const fit = fitFor(p);
                  return (
                    <div
                      key={p.id}
                      className="lineup-row"
                      data-over={over === p.id || undefined}
                      data-sel={sel === p.id || undefined}
                      data-locked={off || undefined}
                      onClick={() => !off && tap(p.id)}
                      {...dragProps(p.id, 'list')}
                      {...dropProps(p.id)}
                    >
                      {!readOnly && <Icon name={off ? 'lock' : 'grip'} size={14} color="var(--ink-2)" label={off ? 'Unavailable' : undefined} />}
                      <PosTag role={p.roles[0]} />
                      <PlayerFace id={p.id} name={p.name} role={p.roles[0]} portrait={portraitUrl(p.id)} size={32} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span className="lineup-pname">{p.name}</span>
                        <span className="mono muted" style={{ fontSize: 11, color: fit < 0.9 ? 'var(--gold)' : undefined }}>{p.roles.join(' ')}</span>
                      </span>
                      <span className="px" style={{ fontSize: 18, width: 26, textAlign: 'right' }}>{p.overall}</span>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {note && <p className="err" style={{ padding: '8px 16px', borderTop: '2px solid var(--ink)', margin: 0 }}>{note}</p>}
        </section>
      </aside>
    </div>
    </div>
  );
}
