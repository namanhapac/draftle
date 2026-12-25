'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FORMATIONS, roleFit, roleOffset, slotBaseY, slotLabel, slotRating, xiRating } from '@/lib/engine/formations';
import { DUTY_BY_KEY, dutiesFor, dutySuit, validDuty } from '@/lib/engine/duties';
import { autoXI, cleanTakers, TACTIC_OPTIONS, toPlayer } from '@/lib/engine-server/sheet';
import type { CornerPlan, SetPieceTakers, Slot, TakerKind } from '@/lib/engine/types';
import { takerSkill } from '@/lib/engine/explain';
import { shapeKnown, type ShapeFamiliarity } from '@/lib/engine/season';
import { Icon, initials, lineOf, PlayerFace, PosTag } from '@/components/ui';
import { portraitUrl } from '@/lib/portraits';
import type { SquadPlayer } from './types';
import { PlanChoice } from './PlanChoice';
import { RoleCard, RolePicker } from './RolePicker';

// The team-management editor: formation, starting XI on a pitch, a role for
// every starter, mentality, team instructions and set-piece takers. It only edits a value; the
// caller decides how to save it (the Set lineup page writes the club row, the
// half-time screen applies it to a live match).

export interface LineupValue {
  formation: string;
  xi: string[]; // player ids, same order as FORMATIONS[formation]
  roles: string[]; // duty keys, same order as xi
  mentality: string;
  tactics: Record<string, string>;
  takers: SetPieceTakers; // whoever isn't named is picked by the engine
}

export const MENTALITIES = ['defensive', 'balanced', 'attacking'];
const TACTIC_LABEL: Record<string, string> = { pressing: 'Pressing', tempo: 'Tempo', width: 'Width', line: 'Defensive line' };
const TAKERS: [TakerKind, string][] = [['penalties', 'Penalties'], ['freeKicks', 'Free kicks'], ['cornersLeft', 'Left corners'], ['cornersRight', 'Right corners']];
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
    takers: cleanTakers(v.takers, (id) => ids.has(id)),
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

/** Shown only when he hasn't recovered from the matches before. */
function Legs({ energy }: { energy: number | undefined }) {
  if (energy === undefined || energy > 95) return null;
  return <span style={{ color: energy < 85 ? '#a8700c' : 'var(--ink-2)' }} title={`Still tired from earlier matches: he kicks off with ${energy}% energy`}> · Legs {energy}%</span>;
}

/** How well the team knows a shape, as a bar under it. */
function Known({ share }: { share: number }) {
  const pct = Math.round(100 * share);
  return (
    <span className="shape-known" title={`Your team knows this shape ${pct}%`} role="img" aria-label={`Known ${pct}%`}>
      <span style={{ width: `${pct}%` }} />
    </span>
  );
}

/** Who takes a set piece: the engine's pick, or any outfield starter, best first, with how good he is at it. */
function TakerSelect({ kind, label, starters, value, readOnly, onPick }: {
  kind: TakerKind; label: string; starters: SquadPlayer[]; value: string | undefined; readOnly?: boolean; onPick: (id: string | undefined) => void;
}) {
  const ranked = starters.map((p) => ({ p, n: takerSkill(p.attrs, kind) })).sort((a, b) => b.n - a.n);
  const named = ranked.find((x) => x.p.id === value); // someone off the pitch can't take them
  // free kicks nobody is named for go to whoever is nearest
  const auto = kind === 'freeKicks' ? 'Auto: nearest man' : `Auto: ${ranked[0]?.p.short_name ?? ''}`;
  return (
    <label className="stack" style={{ gap: 6 }}>
      <span className="lbl">{label}</span>
      {readOnly ? <b style={{ fontSize: 14 }}>{named?.p.short_name ?? auto}</b> : (
        <select className="taker-select" value={named?.p.id ?? ''} onChange={(e) => onPick(e.target.value || undefined)}>
          <option value="">{auto}</option>
          {ranked.map(({ p, n }) => <option key={p.id} value={p.id}>{p.short_name} · {n}</option>)}
        </select>
      )}
    </label>
  );
}

const CORNER_PLANS: [CornerPlan, string][] = [['near', 'Near post'], ['far', 'Far post'], ['short', 'Short']];

/** Where corners go: mixed up unless the manager says. */
function CornerSelect({ value, readOnly, onPick }: { value: CornerPlan | undefined; readOnly?: boolean; onPick: (v: CornerPlan | undefined) => void }) {
  return (
    <label className="stack" style={{ gap: 6 }}>
      <span className="lbl">Corners go</span>
      {readOnly ? <b style={{ fontSize: 14 }}>{CORNER_PLANS.find(([k]) => k === value)?.[1] ?? 'Mixed'}</b> : (
        <select className="taker-select" value={value ?? ''} onChange={(e) => onPick((e.target.value || undefined) as CornerPlan | undefined)}>
          <option value="">Mixed</option>
          {CORNER_PLANS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      )}
    </label>
  );
}

type Drag = { id: string; from: 'pitch' | 'list' } | null;

export function LineupEditor({
  squad, value, onChange, readOnly, locked = [], hurt = [], maxSubs, baseXI, kitColor, condition, familiarity,
}: {
  squad: SquadPlayer[];
  value: LineupValue;
  onChange: (v: LineupValue) => void;
  readOnly?: boolean;
  /** Players who can't be picked (subbed off, sent off, injured). */
  locked?: string[];
  /** Hurt players still in the XI during a match: their place is empty until someone comes on for them. */
  hurt?: string[];
  /** At most this many players outside baseXI may be in the XI (subs left at half-time). */
  maxSubs?: number;
  baseXI?: string[];
  kitColor: string;
  /** Energy at kick-off of players who haven't recovered from earlier matches; everyone else is fresh. */
  condition?: Record<string, number>;
  /** How well the club knows each shape, once it has played. */
  familiarity?: ShapeFamiliarity;
}) {
  const players = useMemo(() => squad.map((s) => toPlayer({ ...s, form: 0, splits: null, spells: [] })), [squad]);
  const byId = useMemo(() => new Map(squad.map((s) => [s.id, s])), [squad]);
  const lockedSet = useMemo(() => new Set(locked), [locked]);
  const [sel, setSel] = useState<string | null>(null); // click-to-swap fallback (touch)
  const [drag, setDrag] = useState<Drag>(null);
  const [over, setOver] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);

  // the role card, once the mouse has rested on a player or his role
  const [card, setCard] = useState<{ i: number; at: DOMRect; right: boolean } | null>(null);
  const cardTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(cardTimer.current), []);
  const hideCard = () => { clearTimeout(cardTimer.current); setCard(null); };
  const roleHover = (i: number) => ({
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== 'mouse' || e.buttons) return;
      const el = e.currentTarget;
      clearTimeout(cardTimer.current);
      cardTimer.current = setTimeout(() => setCard({ i, at: el.getBoundingClientRect(), right: el.classList.contains('role-btn') }), 180);
    },
    onPointerLeave: hideCard,
  });
  useEffect(() => {
    if (!card) return;
    window.addEventListener('scroll', hideCard, true);
    return () => window.removeEventListener('scroll', hideCard, true);
  }, [card]);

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
    const pool = players.filter((p) => (!lockedSet.has(p.id) || onPitch.has(p.id)) && !(hurt.includes(p.id) && maxSubs));
    const nx = autoXI(pool, formation, condition);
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
          onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData('text/plain', id); e.dataTransfer.effectAllowed = 'move'; hideCard(); setDrag({ id, from }); setSel(null); },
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

  const bestRole = (i: number) => {
    const p = byId.get(xi[i]);
    const opts = dutiesFor(slots[i]);
    return p ? opts.reduce((b, d) => (dutySuit(p.attrs, d.key) > dutySuit(p.attrs, b.key) ? d : b), opts[0]).key : opts[0].key;
  };
  const starters = xi.filter((_, i) => slots[i]?.role !== 'GK').map((id) => byId.get(id)).filter((p): p is SquadPlayer => !!p);
  const cardPlayer = card ? byId.get(xi[card.i]) : undefined;
  const cardDuty = card ? DUTY_BY_KEY.get(roles[card.i]) : undefined;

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
            <PlanChoice key={k} small kind={k} label={TACTIC_LABEL[k] ?? k} options={opts} value={value.tactics[k]} disabled={readOnly} onChange={(o) => commit({ tactics: { ...value.tactics, [k]: o } })} />
          ))}
        </div>
        <div className="plan-rating">
          <span className="lbl">XI rating</span>
          <span className="px" style={{ fontSize: 34, lineHeight: 1 }}>{avg}</span>
        </div>
        <div className="plan-pieces" role="group" aria-label="Set pieces">
          <span className="px plan-pieces-title">Set pieces</span>
          {TAKERS.map(([k, label]) => (
            <TakerSelect key={k} kind={k} label={label} starters={starters} value={value.takers[k]} readOnly={readOnly}
              onPick={(id) => { const t = { ...value.takers }; if (id) t[k] = id; else delete t[k]; commit({ takers: t }); }} />
          ))}
          <CornerSelect value={value.takers.cornerPlan} readOnly={readOnly}
            onPick={(v) => { const t = { ...value.takers }; if (v) t.cornerPlan = v; else delete t.cornerPlan; commit({ takers: t }); }} />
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
                    {familiarity && <Known share={shapeKnown(familiarity, f)} />}
                  </button>
                ))}
              </div>
              {familiarity && <p className="muted" style={{ margin: 0, fontSize: 14 }}>Your players learn a shape by playing it. In one they don&apos;t know well yet, they read the game a little worse.</p>}
              <PlanChoice kind="mentality" label="Mentality" options={MENTALITIES} value={value.mentality} onChange={(m) => commit({ mentality: m })} />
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
                {...roleHover(i)}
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
                  {hurt.includes(id) ? 'Injured' : <>{slotLabel(s)} · {duty?.short ?? ''}</>}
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
                        <span className="mono muted" style={{ fontSize: 11, color: fit < 0.9 ? 'var(--gold)' : undefined }}>{hurt.includes(p.id) ? <span style={{ color: 'var(--red)' }}>Injured: bring someone on for him</span> : p.roles.join(' ')}<Legs energy={condition?.[p.id]} /></span>
                      </span>
                      <RolePicker player={p} value={roles[i]} options={dutiesFor(s)} best={bestRole(i)} readOnly={readOnly} hover={roleHover(i)}
                        onPick={(key) => { const nr = [...roles]; nr[i] = key; commit({ roles: nr }); }} />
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
                        <span className="mono muted" style={{ fontSize: 11, color: fit < 0.9 ? 'var(--gold)' : undefined }}>{p.roles.join(' ')}<Legs energy={condition?.[p.id]} /></span>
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
    {card && cardPlayer && cardDuty && <RoleCard at={card.at} right={card.right} player={cardPlayer} duty={cardDuty} best={cardDuty.key === bestRole(card.i)} />}
    </div>
  );
}
