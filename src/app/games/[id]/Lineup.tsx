'use client';
import { useEffect, useMemo, useState } from 'react';
import { clubFamiliarity } from '@/lib/engine-server/familiarity';
import type { ShapeFamiliarity } from '@/lib/engine/familiarity';
import { createClient } from '@/lib/supabase/client';
import { Crest, Icon } from '@/components/ui';
import { LineupEditor, normalizeLineup, type LineupValue } from './LineupEditor';
import type { Club, SquadPlayer } from './types';

// The Set lineup page: the lineup editor plus saving to your club row. The
// match runner reads formation, XI, roles and instructions at kickoff.

export function Lineup({ club, squad, onSaved, readOnly, header }: { club: Club; squad: SquadPlayer[]; onSaved: () => void; readOnly?: boolean; header?: React.ReactNode }) {
  const supabase = useMemo(() => createClient(), []);
  const [value, setValue] = useState<LineupValue>(() =>
    normalizeLineup(squad, { formation: club.formation, xi: club.starting_xi, roles: club.xi_roles ?? [], mentality: club.mentality, tactics: club.tactics ?? {} }),
  );
  const savedOk = club.starting_xi?.length === 11 && club.starting_xi.every((id, i) => value.xi[i] === id) && club.formation === value.formation;
  const [dirty, setDirty] = useState(!savedOk);
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [familiarity, setFamiliarity] = useState<ShapeFamiliarity>();
  useEffect(() => {
    let live = true;
    clubFamiliarity(supabase, club.id).then((f) => live && setFamiliarity(f)).catch(() => {});
    return () => { live = false; };
  }, [supabase, club.id]);

  async function save() {
    setSaving(true);
    const onPitch = new Set(value.xi);
    const bench = [...squad]
      .filter((s) => !onPitch.has(s.id))
      .sort((a, b) => (b.overall ?? 0) - (a.overall ?? 0))
      .slice(0, 9)
      .map((s) => s.id);
    const { error } = await supabase
      .from('clubs')
      .update({ formation: value.formation, starting_xi: value.xi, xi_roles: value.roles, bench, mentality: value.mentality, tactics: value.tactics })
      .eq('id', club.id);
    setSaving(false);
    setMsg(error ? error.message : null);
    if (!error) { setDirty(false); onSaved(); }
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
            <button className="btn primary large" disabled={!dirty || saving} onClick={save}>
              <Icon name="check" /> {dirty ? 'Save lineup' : 'Lineup saved'}
            </button>
          </div>
        )}
      </div>
      <LineupEditor
        squad={squad}
        value={value}
        onChange={(v) => { setValue(v); setDirty(true); setMsg(null); }}
        readOnly={readOnly}
        kitColor={club.primary_color}
        familiarity={familiarity}
      />
    </div>
  );
}
