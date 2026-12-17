'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { ClubFields, ClubPreview, emptyClub } from '@/components/ClubFields';
import { CloseLink, PitchPanel, Split, Steps, TopBar } from '@/components/shell';
import { Icon, Sprite } from '@/components/ui';

type Mode = 'league' | 'tournament' | 'quick';
const MODES: { id: Mode; name: string; img: string; lines: string[] }[] = [
  { id: 'league', name: 'League', img: 'ball.png', lines: ['Double round robin', 'Home and away'] },
  { id: 'tournament', name: 'Tournament', img: 'trophy.png', lines: ['Group stage', 'Semis and a final'] },
  { id: 'quick', name: 'Quick game', img: 'ball.png', lines: ['Single round robin', 'Done in one sitting'] },
];

function Seg<T extends string | number>({ options, value, onChange, label, fmt = String }: { options: T[]; value: T; onChange: (v: T) => void; label: string; fmt?: (v: T) => string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => <button key={String(o)} type="button" aria-pressed={o === value} onClick={() => onChange(o)}>{fmt(o)}</button>)}
    </div>
  );
}

function SettingRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr', alignItems: 'center', gap: 16, padding: '14px 0', borderBottom: '2px solid var(--ground-2)' }}>
      <span style={{ fontWeight: 700 }}>{label}</span>
      {children}
    </div>
  );
}

// New game: mode and settings, then your club, then the lobby.
export default function NewGame() {
  const userId = useRequireUser();
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<Mode>('league');
  const [players, setPlayers] = useState(4);
  const [budget, setBudget] = useState(200);
  const [squad, setSquad] = useState(18);
  const [timer, setTimer] = useState(45);
  const [club, setClub] = useState(emptyClub());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { data, error } = await createClient().rpc('create_game', {
      p_name: name.trim() || 'New game',
      p_mode: mode,
      p_club_name: club.name,
      p_club_short: club.short,
      p_primary_color: club.primary,
      p_secondary_color: club.secondary,
      p_home_ground: club.ground || null,
      p_min_players: players,
      p_budget_m: budget,
      p_squad_size: squad,
      p_pick_seconds: timer,
    });
    setBusy(false);
    if (error) setErr(error.message);
    else router.push(`/games/${data.id}`);
  }

  if (!userId) return <TopBar right={<CloseLink />} />;

  if (step === 2) {
    return (
      <>
        <TopBar right={<CloseLink />} />
        <Split art={<PitchPanel><ClubPreview value={club} /></PitchPanel>}>
          <form onSubmit={create} className="stack" style={{ gap: 18 }}>
            <Steps at={2} />
            <div className="row"><h1 className="title">Your club</h1><span className="tag">{name || 'New game'}</span></div>
            <ClubFields value={club} onChange={setClub} />
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn ghost" onClick={() => setStep(1)}><Icon name="back" size={14} /> Back</button>
              <button type="submit" className="btn primary large" disabled={busy}><Icon name="check" size={16} /> Create game</button>
            </div>
            {err && <p className="err" role="alert">{err}</p>}
          </form>
        </Split>
      </>
    );
  }

  return (
    <>
      <TopBar right={<CloseLink />} />
      <main className="page" style={{ paddingTop: 40 }}>
        <Steps at={1} />
        <h1 className="title" style={{ marginBottom: 24 }}>New game</h1>
        <div className="grid-main" style={{ gridTemplateColumns: 'minmax(0, 1fr) 460px', gap: 40 }}>
          <div className="stack" style={{ gap: 24 }}>
            <div role="radiogroup" aria-label="Mode" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 16 }}>
              {MODES.map((m) => {
                const on = m.id === mode;
                return (
                  <button key={m.id} type="button" role="radio" aria-checked={on} onClick={() => setMode(m.id)}
                    style={{ position: 'relative', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 14, padding: 20, borderRadius: 4, cursor: 'pointer', color: 'var(--ink)',
                      background: 'var(--card)', border: on ? '3px solid var(--ink)' : '2px solid var(--ground-3)', boxShadow: on ? '5px 5px 0 var(--red)' : 'none' }}>
                    {on && <span className="tag" style={{ position: 'absolute', right: 14, top: 14, background: 'var(--red)', color: 'var(--on-red)' }}>Selected</span>}
                    <Sprite src={m.img} w={56} h={m.img === 'trophy.png' ? 64 : 56} />
                    <span className="px" style={{ fontSize: 24 }}>{m.name}</span>
                    <span className="stack" style={{ gap: 4 }}>
                      {m.lines.map((l) => <span key={l} className="row" style={{ gap: 8, fontSize: 14 }}><Icon name="check" size={12} color="var(--pitch)" />{l}</span>)}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="panel" style={{ overflow: 'hidden', height: 192 }} aria-hidden="true">
              <div className="stadium-strip" style={{ borderTop: 0 }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/sprites/stadium.png" alt="" />
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/sprites/stadium.png" alt="" />
              </div>
            </div>
          </div>

          <form onSubmit={(e) => { e.preventDefault(); setStep(2); }}>
            <SettingRow label="Game name">
              <div className="input" style={{ minHeight: 44 }}><input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="GPT League · S3" aria-label="Game name" /></div>
            </SettingRow>
            <SettingRow label="Managers">
              <div className="seg" style={{ width: 156 }}>
                <button type="button" aria-label="Fewer managers" onClick={() => setPlayers(Math.max(4, players - 1))}>-</button>
                <span className="px" style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, borderRight: '2px solid var(--ink)' }}>{players}</span>
                <button type="button" aria-label="More managers" onClick={() => setPlayers(Math.min(8, players + 1))}>+</button>
              </div>
            </SettingRow>
            <SettingRow label="Budget"><Seg label="Budget" options={[150, 200, 250]} value={budget} onChange={setBudget} fmt={(v) => `${v}M`} /></SettingRow>
            <SettingRow label="Squad size"><Seg label="Squad size" options={[14, 16, 18]} value={squad} onChange={setSquad} /></SettingRow>
            <SettingRow label="Draft"><Seg label="Draft" options={['Snake']} value="Snake" onChange={() => {}} /></SettingRow>
            <SettingRow label="Pick timer"><Seg label="Pick timer" options={[30, 45, 60]} value={timer} onChange={setTimer} fmt={(v) => `${v}s`} /></SettingRow>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 24 }}>
              <button type="submit" className="btn primary large">Next: your club <Icon name="arrow" size={16} /></button>
            </div>
          </form>
        </div>
      </main>
    </>
  );
}
