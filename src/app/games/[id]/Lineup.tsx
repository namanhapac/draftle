'use client';
import { useContext, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Crest, Icon } from '@/components/ui';
import { LineupEditor, normalizeLineup, type LineupValue } from './LineupEditor';
import type { SeasonState } from '@/lib/engine/season';
import type { Club, SquadPlayer } from './types';
import { DemoMode } from './demo';

// The Set lineup page: the lineup editor plus saving to your club row. The
// match runner reads formation, XI, roles and instructions at kickoff.

/** Ready-up for the next match from the lineup page: 'can' shows Save and ready, 'waiting' means you are ready already. */
export interface ReadyUp { state: 'can' | 'waiting'; go: () => Promise<void>; open: () => void }

export function Lineup({ club, squad, onSaved, readOnly, header, ready, season }: { club: Club; squad: SquadPlayer[]; onSaved: () => void; readOnly?: boolean; header?: React.ReactNode; ready?: ReadyUp; season?: SeasonState }) {
  const supabase = useMemo(() => createClient(), []);
  const demo = useContext(DemoMode);
  const [value, setValue] = useState<LineupValue>(() =>
    normalizeLineup(squad, { formation: club.formation, xi: club.starting_xi, roles: club.xi_roles ?? [], mentality: club.mentality, tactics: club.tactics ?? {}, takers: club.set_pieces ?? {} }),
  );
  const savedOk = club.starting_xi?.length === 11 && club.starting_xi.every((id, i) => value.xi[i] === id) && club.formation === value.formation;
  const [dirty, setDirty] = useState(!savedOk);
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(): Promise<boolean> {
    if (demo) { setDirty(false); return true; }
    setSaving(true);
    const onPitch = new Set(value.xi);
    const bench = [...squad]
      .filter((s) => !onPitch.has(s.id))
      .sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0))
      .slice(0, 9)
      .map((s) => s.id);
    const { error } = await supabase
      .from('clubs')
      .update({ formation: value.formation, starting_xi: value.xi, xi_roles: value.roles, bench, mentality: value.mentality, tactics: value.tactics, set_pieces: value.takers })
      .eq('id', club.id);
    setSaving(false);
    setMsg(error ? error.message : null);
    if (!error) { setDirty(false); onSaved(); }
    return !error;
  }
  // Readying can take a few seconds (against a bot the first half is simulated
  // before the call returns), so the button says so instead of looking idle.
  const [readying, setReadying] = useState(false);
  async function saveAndReady() {
    setReadying(true);
    try {
      if (dirty && !(await save())) return;
      await ready?.go();
    } finally { setReadying(false); }
  }

  return (
    <div className="page">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 20 }}>
        {header ?? (
          <div className="row" style={{ gap: 14, flexWrap: 'nowrap' }}>
            <Crest primary={club.primary_color} secondary={club.secondary_color} look={club.club_look} size={44} />
            <h1 className="title" style={{ fontSize: 36 }}>{readOnly ? 'Final lineup' : 'Set lineup'}</h1>
          </div>
        )}
        {!readOnly && (
          <div className="row" style={{ gap: 12 }}>
            {msg && <span className="err">{msg}</span>}
            {ready ? (
              <>
                <button className={dirty ? 'btn large' : 'btn large'} disabled={!dirty || saving || readying} onClick={save}>
                  <Icon name="check" /> {dirty ? 'Save lineup' : 'Lineup saved'}
                </button>
                {ready.state === 'waiting' ? (
                  <button className="btn dark large" onClick={ready.open}><Icon name="clock" /> Ready · waiting</button>
                ) : (
                  <button className="btn primary large" disabled={saving || readying || value.xi.length !== 11} onClick={saveAndReady}>
                    <Icon name="ball" /> {readying ? 'Getting ready…' : dirty ? 'Save lineup and ready' : 'Ready up'}
                  </button>
                )}
              </>
            ) : (
              <button className="btn primary large" disabled={!dirty || saving} onClick={save}>
                <Icon name="check" /> {dirty ? 'Save lineup' : 'Lineup saved'}
              </button>
            )}
          </div>
        )}
      </div>
      <LineupEditor
        squad={squad}
        value={value}
        onChange={(v) => { setValue(v); setDirty(true); setMsg(null); }}
        readOnly={readOnly}
        kitColor={club.primary_color}
        condition={season?.condition}
        familiarity={season?.familiarity}
      />
    </div>
  );
}
