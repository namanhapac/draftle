'use client';

export interface ClubInput {
  name: string;
  short: string;
  primary: string;
  secondary: string;
  ground: string;
}

// "Create your club" (screen map step 5). The club only exists in this game.
export function ClubFields({ value, onChange }: { value: ClubInput; onChange: (v: ClubInput) => void }) {
  const set = (k: keyof ClubInput) => (e: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [k]: e.target.value });
  return (
    <fieldset className="card">
      <legend>Your club (lives only in this game)</legend>
      <label>Club name</label>
      <input required maxLength={40} value={value.name} onChange={set('name')} />
      <label>3-letter code</label>
      <input required pattern="[A-Za-z]{3}" maxLength={3} value={value.short} onChange={set('short')} />
      <div className="row">
        <div><label>Main color</label><input type="color" value={value.primary} onChange={set('primary')} /></div>
        <div><label>Second color</label><input type="color" value={value.secondary} onChange={set('secondary')} /></div>
      </div>
      <label>Home ground</label>
      <input maxLength={60} value={value.ground} onChange={set('ground')} />
    </fieldset>
  );
}

export const emptyClub = (primary = '#1f6feb'): ClubInput => ({ name: '', short: '', primary, secondary: '#ffffff', ground: '' });
