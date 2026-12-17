'use client';
import { Crest, Icon } from './ui';

export interface ClubInput {
  name: string;
  short: string;
  primary: string;
  secondary: string;
  ground: string;
}

const COLOURS = ['#1D3557', '#2F6FDB', '#C42E24', '#FF5E2B', '#13563B', '#E9A426', '#6BA4E8', '#22201C', '#F6EEDC', '#7A2E8E'];
const CRESTS: [string, string][] = [['#1D3557', '#F6EEDC'], ['#C42E24', '#22201C'], ['#13563B', '#E9A426'], ['#E9A426', '#22201C'], ['#C42E24', '#F6EEDC'], ['#6BA4E8', '#22201C']];
const NAMES = ['Rovers', 'Athletic', 'United', 'City', 'Wanderers', 'Albion', 'Dynamo', 'Sporting', 'Town', 'Rangers'];
const GROUNDS = ['The Riverside', 'Old Mill Lane', 'The Furnace', 'Harbour Park', 'The Den', 'Kingsmeadow', 'Station Road'];

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

export const emptyClub = (primary = '#1D3557'): ClubInput => ({ name: '', short: '', primary, secondary: '#F6EEDC', ground: '' });

function Swatches({ label, value, onPick }: { label: string; value: string; onPick: (c: string) => void }) {
  return (
    <div className="field">
      <span className="lbl">{label}</span>
      <div className="row" style={{ gap: 8 }} role="radiogroup" aria-label={label}>
        {COLOURS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value.toLowerCase() === c.toLowerCase()}
            aria-label={c}
            onClick={() => onPick(c)}
            style={{
              width: 40, height: 40, borderRadius: 4, background: c, cursor: 'pointer', border: '2px solid var(--ink)',
              outline: value.toLowerCase() === c.toLowerCase() ? '3px solid var(--red)' : 'none', outlineOffset: 2,
            }}
          />
        ))}
      </div>
    </div>
  );
}

/** Big crest + name plate preview, for the pitch panel. */
export function ClubPreview({ value }: { value: ClubInput }) {
  return (
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 28 }}>
      <Crest primary={value.primary} secondary={value.secondary} size={168} />
      <div className="panel dark" style={{ padding: '14px 24px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, minWidth: 280 }}>
        <span className="px" style={{ fontSize: 30, color: 'var(--ground)' }}>{value.name || 'Your club'}</span>
        <span className="row" style={{ gap: 10 }}>
          <span className="tag" style={{ background: value.primary, color: '#FFF7E8' }}>{value.short || 'ABC'}</span>
          {value.ground && <span className="lbl" style={{ color: 'var(--muted)' }}>{value.ground}</span>}
        </span>
      </div>
    </div>
  );
}

// "Your club": it only exists inside this game.
export function ClubFields({ value, onChange }: { value: ClubInput; onChange: (v: ClubInput) => void }) {
  const set = (patch: Partial<ClubInput>) => onChange({ ...value, ...patch });

  function shuffle() {
    const [primary, secondary] = pick(CRESTS);
    const word = pick(['North', 'Old', 'Royal', 'Port', 'East', 'Bridge', 'Red', 'Iron']);
    const name = `${word} ${pick(NAMES)}`;
    onChange({ name, short: (word.slice(0, 2) + name.split(' ')[1][0]).toUpperCase(), primary, secondary, ground: pick(GROUNDS) });
  }

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="row" style={{ gap: 12, alignItems: 'flex-start', flexWrap: 'nowrap' }}>
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="club-name">Club name</label>
          <div className="input"><input id="club-name" required maxLength={40} value={value.name} onChange={(e) => set({ name: e.target.value })} /></div>
        </div>
        <div className="field" style={{ width: 120 }}>
          <label htmlFor="club-short">Short name</label>
          <div className="input">
            <input id="club-short" required pattern="[A-Za-z]{3}" maxLength={3} value={value.short} onChange={(e) => set({ short: e.target.value.toUpperCase() })} style={{ textTransform: 'uppercase' }} />
          </div>
        </div>
      </div>
      <div className="field">
        <span className="lbl">Crest</span>
        <div className="row" style={{ gap: 10 }}>
          {CRESTS.map(([p, s]) => {
            const on = value.primary === p && value.secondary === s;
            return (
              <button key={p + s} type="button" aria-pressed={on} aria-label={`Crest ${p} and ${s}`} onClick={() => set({ primary: p, secondary: s })}
                style={{ width: 64, height: 64, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--card)', borderRadius: 4, cursor: 'pointer',
                  border: on ? '3px solid var(--ink)' : '2px solid var(--ground-3)', boxShadow: on ? '3px 3px 0 var(--red)' : 'none' }}>
                <Crest primary={p} secondary={s} size={36} />
              </button>
            );
          })}
        </div>
      </div>
      <Swatches label="Home kit" value={value.primary} onPick={(c) => set({ primary: c })} />
      <Swatches label="Away kit" value={value.secondary} onPick={(c) => set({ secondary: c })} />
      <div className="field">
        <label htmlFor="club-ground">Home ground</label>
        <div className="input"><Icon name="flag" size={14} color="var(--ink-2)" /><input id="club-ground" maxLength={60} value={value.ground} onChange={(e) => set({ ground: e.target.value })} /></div>
      </div>
      <div><button type="button" className="btn" onClick={shuffle}><Icon name="swap" size={14} /> Shuffle</button></div>
    </div>
  );
}
