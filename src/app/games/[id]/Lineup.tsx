'use client';
import { useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { FORMATIONS, roleFit } from '@/lib/engine/formations';
import { autoXI, TACTIC_OPTIONS, toPlayer } from '@/lib/engine-server/sheet';
import { Crest, Icon, initials, lineOf, PlayerFace, PosTag } from '@/components/ui';
import { portraitUrl } from '@/lib/portraits';
import type { Club, SquadPlayer } from './types';

// Formation, starting XI, mentality and team instructions for your club, on a
// pitch. Saved on the club row; the match runner reads it at kickoff.

const MENTALITIES = ['defensive', 'balanced', 'attacking'];
const ROW_Y: Record<string, number> = { GK: 90, LB: 71, CB: 73, RB: 71, DM: 57, CM: 46, AM: 33, LW: 20, RW: 20, ST: 14 };
const LANE = { L: 0, C: 1, R: 2 } as const;
const TACTIC_LABEL: Record<string, string> = { pressing: 'Pressing', tempo: 'Tempo', width: 'Width', line: 'Defensive line' };
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Where each slot of a formation sits on a vertical pitch (percent). */
function slotPositions(formation: string) {
  const slots = FORMATIONS[formation];
  const rows = new Map<number, number[]>();
  slots.forEach((s, i) => {
    const key = s.role === 'LB' || s.role === 'RB' ? ROW_Y.CB : s.role === 'LW' || s.role === 'RW' ? ROW_Y.ST : ROW_Y[s.role] ?? 50;
    rows.set(key, [...(rows.get(key) ?? []), i]);
  });
  const out: { x: number; y: number }[] = [];
  for (const idx of rows.values()) {
    idx.sort((a, b) => LANE[slots[a].lane] - LANE[slots[b].lane] || a - b);
    idx.forEach((i, k) => {
      out[i] = { x: ((k + 1) / (idx.length + 1)) * 100, y: ROW_Y[slots[i].role] ?? 50 };
    });
  }
  return out;
}

export function Lineup({ club, squad, onSaved, readOnly }: { club: Club; squad: SquadPlayer[]; onSaved: () => void; readOnly?: boolean }) {
  const supabase = useMemo(() => createClient(), []);
  const players = useMemo(
    () => squad.map((s) => toPlayer({ ...s, form: 0, splits: null, spells: [] })),
    [squad],
  );
  const byId = useMemo(() => new Map(squad.map((s) => [s.id, s])), [squad]);

  const initialFormation = FORMATIONS[club.formation] ? club.formation : '4-3-3';
  const validSaved = club.starting_xi?.length === 11 && club.starting_xi.every((id) => byId.has(id));
  const [formation, setFormation] = useState(initialFormation);
  const [xi, setXi] = useState<string[]>(() => (validSaved ? club.starting_xi : autoXI(players, initialFormation)));
  const [mentality, setMentality] = useState(MENTALITIES.includes(club.mentality) ? club.mentality : 'balanced');
  const [tactics, setTactics] = useState<Record<string, string>>(() => ({ pressing: 'mid', tempo: 'normal', width: 'normal', line: 'normal', ...(club.tactics ?? {}) }));
  const [slot, setSlot] = useState<number | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [dirty, setDirty] = useState(!validSaved);

  const slots = FORMATIONS[formation];
  const pos = useMemo(() => slotPositions(formation), [formation]);
  const valid = xi.length === 11 && xi.every(Boolean) && new Set(xi).size === 11;
  const onPitch = new Set(xi);
  const avg = Math.round(xi.reduce((s, id) => s + (byId.get(id)?.overall ?? 0), 0) / 11);

  function change(fn: () => void) {
    if (readOnly) return;
    fn();
    setDirty(true);
    setMsg(null);
  }
  function place(id: string) {
    if (slot === null) return;
    const at = slot;
    change(() =>
      setXi((cur) => {
        const next = [...cur];
        const other = next.indexOf(id);
        if (other >= 0) next[other] = next[at]; // swap if already on the pitch
        next[at] = id;
        return next;
      }),
    );
  }

  async function save() {
    const bench = squad
      .filter((s) => !onPitch.has(s.id))
      .sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0))
      .slice(0, 9)
      .map((s) => s.id);
    const { error } = await supabase.from('clubs').update({ formation, starting_xi: xi, bench, mentality, tactics }).eq('id', club.id);
    setMsg(error ? error.message : null);
    if (!error) { setDirty(false); onSaved(); }
  }

  const selectedRole = slot !== null ? slots[slot].role : null;
  const LINE_ORDER = ['GK', 'DEF', 'MID', 'FWD'];
  const list = [...squad].sort((a, b) =>
    selectedRole
      ? roleFit(b.roles, selectedRole) * (b.overall ?? 0) - roleFit(a.roles, selectedRole) * (a.overall ?? 0)
      : LINE_ORDER.indexOf(lineOf(a.roles[0])) - LINE_ORDER.indexOf(lineOf(b.roles[0])) || (b.overall ?? 0) - (a.overall ?? 0),
  );

  return (
    <div className="page">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 20 }}>
        <div className="row" style={{ gap: 14, flexWrap: 'nowrap' }}>
          <Crest primary={club.primary_color} secondary={club.secondary_color} size={44} />
          <h1 className="title" style={{ fontSize: 36 }}>{readOnly ? 'Final lineup' : 'Set lineup'}</h1>
        </div>
        <div className="row">
          <span className="lbl">XI rating</span>
          <span className="px" style={{ fontSize: 28 }}>{avg}</span>
        </div>
      </div>

      <div className="grid-main" style={{ gridTemplateColumns: 'minmax(0, 1fr) 380px' }}>
        <div className="stack" style={{ gap: 16 }}>
          <div className="row">
            <div className="seg" role="group" aria-label="Formation">
              {Object.keys(FORMATIONS).map((f) => (
                <button key={f} aria-pressed={formation === f} disabled={readOnly} onClick={() => change(() => { setFormation(f); setXi(autoXI(players, f)); setSlot(null); })}>{f}</button>
              ))}
            </div>
            <div className="seg" role="group" aria-label="Mentality">
              {MENTALITIES.map((m) => (
                <button key={m} aria-pressed={mentality === m} disabled={readOnly} onClick={() => change(() => setMentality(m))}>{cap(m)}</button>
              ))}
            </div>
          </div>

          <div
            role="group" aria-label="Pitch"
            style={{
              position: 'relative', aspectRatio: '68 / 80', maxHeight: 720, width: '100%', border: '2px solid var(--ink)', borderRadius: 4, overflow: 'hidden',
              background: 'repeating-linear-gradient(180deg, var(--pitch-2) 0 10%, var(--pitch) 10% 20%)',
            }}
          >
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
              const fit = p ? roleFit(p.roles, slots[i].role) : 1;
              const sel = slot === i;
              return (
                <button
                  key={i}
                  onClick={() => !readOnly && setSlot(sel ? null : i)}
                  aria-pressed={sel}
                  aria-label={`${slots[i].role}: ${p?.name ?? 'empty'}`}
                  style={{
                    position: 'absolute', left: `${pos[i].x}%`, top: `${pos[i].y}%`, transform: 'translate(-50%, -50%)',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, background: 'none', border: 0, cursor: readOnly ? 'default' : 'pointer', padding: 0, width: 96,
                  }}
                >
                  <span style={{
                    width: 40, height: 40, borderRadius: '50%', background: slots[i].role === 'GK' ? 'var(--gold)' : club.primary_color, color: '#FFF7E8',
                    border: `3px solid ${sel ? 'var(--red-l)' : fit < 0.9 ? 'var(--gold)' : 'var(--ink)'}`, boxShadow: sel ? '0 0 0 3px #FFF7E8' : '2px 2px 0 var(--ink)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--px)', fontWeight: 700, fontSize: 16, textShadow: '1px 1px 0 #22201C',
                  }}>
                    {p?.kit_number ?? (p ? initials(p.name) : '?')}
                  </span>
                  <span style={{ background: 'var(--ink)', color: 'var(--ground)', fontSize: 11, fontWeight: 700, padding: '2px 6px', borderRadius: 2, whiteSpace: 'nowrap', maxWidth: 96, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {p?.short_name ?? '–'}
                  </span>
                  <span className="mono" style={{ fontSize: 10, color: fit < 0.9 ? 'var(--gold)' : '#FFF7E8' }}>{slots[i].role}</span>
                </button>
              );
            })}
          </div>

          <section className="panel" aria-label="Team instructions">
            {Object.entries(TACTIC_OPTIONS).map(([k, opts]) => (
              <div key={k} className="row" style={{ justifyContent: 'space-between', padding: '10px 16px', borderBottom: '2px solid var(--ground-2)' }}>
                <span className="lbl">{TACTIC_LABEL[k] ?? k}</span>
                <div className="seg" role="group" aria-label={TACTIC_LABEL[k] ?? k} style={{ minWidth: 300 }}>
                  {opts.map((o) => (
                    <button key={o} aria-pressed={tactics[k] === o} disabled={readOnly} style={{ minHeight: 36 }} onClick={() => change(() => setTactics({ ...tactics, [k]: o }))}>{cap(o)}</button>
                  ))}
                </div>
              </div>
            ))}
          </section>
        </div>

        <aside className="stack" style={{ gap: 16, position: 'sticky', top: 16 }}>
          <section className="panel shadow" aria-label="Squad">
            <div className="panel-head">
              <span className="lbl">{selectedRole ? `Best for ${selectedRole}` : 'Squad'}</span>
              {slot !== null && <button className="btn ghost small" onClick={() => setSlot(null)}><Icon name="x" size={10} /> Done</button>}
            </div>
            <div style={{ maxHeight: 520, overflowY: 'auto' }}>
              {list.map((s) => {
                const inXI = onPitch.has(s.id);
                const fit = selectedRole ? roleFit(s.roles, selectedRole) : 1;
                return (
                  <button
                    key={s.id}
                    onClick={() => place(s.id)}
                    disabled={slot === null || readOnly}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '8px 16px', border: 0, borderBottom: '2px solid var(--ground-2)',
                      background: slot !== null && xi[slot] === s.id ? '#f3d9c4' : 'transparent', textAlign: 'left', cursor: slot === null ? 'default' : 'pointer', color: 'var(--ink)',
                    }}
                  >
                    <PlayerFace id={s.id} name={s.name} role={s.roles[0]} portrait={portraitUrl(s.id)} size={40} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontWeight: 700, fontSize: 14 }}>{s.name}</span>
                      <span className="mono muted" style={{ fontSize: 11 }}>{s.roles.join(' ')}{fit < 0.9 ? ' · off role' : ''}</span>
                    </span>
                    <PosTag role={s.roles[0]} />
                    <span className="px" style={{ fontSize: 18, width: 26, textAlign: 'right' }}>{s.overall}</span>
                    <span className="lbl" style={{ width: 26, color: inXI ? 'var(--pitch)' : 'var(--ink-2)' }}>{inXI ? 'XI' : 'Sub'}</span>
                  </button>
                );
              })}
            </div>
          </section>
          {!readOnly && (
            <>
              <button className="btn full" onClick={() => change(() => setXi(autoXI(players, formation)))}><Icon name="bolt" /> Auto pick best XI</button>
              <button className="btn primary large full" disabled={!valid || !dirty} onClick={save}>
                <Icon name="check" /> {dirty ? 'Save lineup' : 'Lineup saved'}
              </button>
              {msg && <p className="err">{msg}</p>}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
