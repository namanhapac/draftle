'use client';
import { useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { FORMATIONS, roleFit } from '@/lib/engine/formations';
import { autoXI, TACTIC_OPTIONS, toPlayer } from '@/lib/engine-server/sheet';
import type { Player } from '@/lib/engine/types';

// Pick formation, starting XI, mentality and team instructions for your club.
// Saved on the club row; the match runner reads it at kickoff. Placeholder UI.

export interface SquadPlayer { id: string; name: string; short_name: string; nation: string; roles: string[]; attrs: Player['attrs']; overall: number | null }
export interface LineupClub { id: string; formation: string; starting_xi: string[]; bench: string[]; mentality: string; tactics: Record<string, string> | null }

const MENTALITIES = ['defensive', 'balanced', 'attacking'];

export function Lineup({ club, squad, onSaved }: { club: LineupClub; squad: SquadPlayer[]; onSaved: () => void }) {
  const supabase = useMemo(() => createClient(), []);
  const players = useMemo(
    () => squad.map((s) => toPlayer({ ...s, form: 0, splits: null, spells: [], kit_number: null })),
    [squad],
  );
  const byId = useMemo(() => new Map(squad.map((s) => [s.id, s])), [squad]);

  const initialFormation = FORMATIONS[club.formation] ? club.formation : '4-3-3';
  const validSaved = club.starting_xi?.length === 11 && club.starting_xi.every((id) => byId.has(id));
  const [formation, setFormation] = useState(initialFormation);
  const [xi, setXi] = useState<string[]>(() => (validSaved ? club.starting_xi : autoXI(players, initialFormation)));
  const [mentality, setMentality] = useState(MENTALITIES.includes(club.mentality) ? club.mentality : 'balanced');
  const [tactics, setTactics] = useState<Record<string, string>>(() => ({ pressing: 'mid', tempo: 'normal', width: 'normal', line: 'normal', ...(club.tactics ?? {}) }));
  const [msg, setMsg] = useState<string | null>(null);

  const slots = FORMATIONS[formation];
  const dupes = new Set(xi.filter((id, i) => xi.indexOf(id) !== i));
  const valid = xi.length === 11 && xi.every(Boolean) && dupes.size === 0;

  function changeFormation(f: string) {
    setFormation(f);
    setXi(autoXI(players, f));
  }

  function setSlot(i: number, id: string) {
    setXi((cur) => {
      const next = [...cur];
      const other = next.indexOf(id);
      if (other >= 0) next[other] = next[i]; // swap if already picked elsewhere
      next[i] = id;
      return next;
    });
  }

  async function save() {
    setMsg(null);
    const onPitch = new Set(xi);
    const bench = squad
      .filter((s) => !onPitch.has(s.id))
      .sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0))
      .slice(0, 9)
      .map((s) => s.id);
    const { error } = await supabase
      .from('clubs')
      .update({ formation, starting_xi: xi, bench, mentality, tactics })
      .eq('id', club.id);
    setMsg(error ? error.message : 'Saved');
    if (!error) onSaved();
  }

  return (
    <div className="card">
      <h2>Your lineup</h2>
      <div className="row">
        <div style={{ flex: 1 }}>
          <label>Formation</label>
          <select value={formation} onChange={(e) => changeFormation(e.target.value)}>
            {Object.keys(FORMATIONS).map((f) => <option key={f}>{f}</option>)}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <label>Mentality</label>
          <select value={mentality} onChange={(e) => setMentality(e.target.value)}>
            {MENTALITIES.map((m) => <option key={m}>{m}</option>)}
          </select>
        </div>
        {Object.entries(TACTIC_OPTIONS).map(([k, opts]) => (
          <div key={k} style={{ flex: 1 }}>
            <label>{k}</label>
            <select value={tactics[k]} onChange={(e) => setTactics({ ...tactics, [k]: e.target.value })}>
              {opts.map((o) => <option key={o}>{o}</option>)}
            </select>
          </div>
        ))}
      </div>
      <table>
        <tbody>
          {slots.map((slot, i) => (
            <tr key={i}>
              <td>{slot.role}</td>
              <td>
                <select value={xi[i] ?? ''} onChange={(e) => setSlot(i, e.target.value)}>
                  {[...players]
                    .sort((a, b) => roleFit(b.roles, slot.role) * (byId.get(b.id)?.overall ?? 0) - roleFit(a.roles, slot.role) * (byId.get(a.id)?.overall ?? 0))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {p.roles.join('/')} · {byId.get(p.id)?.overall ?? '?'}
                        {roleFit(p.roles, slot.role) < 0.9 ? ' · out of position' : ''}
                      </option>
                    ))}
                </select>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ marginTop: 12 }}>
        <button disabled={!valid} onClick={save}>Save lineup</button>
        <button className="ghost" onClick={() => setXi(autoXI(players, formation))}>Best XI</button>
        {msg && <span className="muted">{msg}</span>}
      </div>
    </div>
  );
}
