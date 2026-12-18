'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireManager, useRequireUser } from '@/lib/hooks/useUser';
import { ClubFields, ClubPreview, emptyClub } from '@/components/ClubFields';
import { CloseLink, PitchPanel, Split, Steps, TopBar } from '@/components/shell';
import { Icon, Sprite } from '@/components/ui';
import { Figurine } from '@/components/Figurine';
import { BOT_LOOKS, asLook, type Look } from '@/lib/kit';

type Mode = 'league' | 'tournament' | 'quick';
const MODES: { id: Mode; name: string; lines: string[] }[] = [
  { id: 'league', name: 'League', lines: ['Play every rival twice', 'Most points wins'] },
  { id: 'tournament', name: 'Tournament', lines: ['Groups, then knockouts', 'Win the final'] },
  { id: 'quick', name: 'Quick game', lines: ['Play every rival once', 'Done in one sitting'] },
];

/** Matchdays and fixtures for n clubs, matching generate_fixtures in the database. */
function schedule(mode: Mode, n: number) {
  const rounds = (k: number) => (k % 2 === 0 ? k - 1 : k);
  const games = (k: number) => (k * (k - 1)) / 2;
  if (mode === 'league') return { days: 2 * rounds(n), fixtures: 2 * games(n) };
  if (mode === 'quick') return { days: rounds(n), fixtures: games(n) };
  if (n <= 5) return { days: rounds(n) + 2, fixtures: games(n) + 3 };
  const a = Math.ceil(n / 2), b = Math.floor(n / 2);
  return { days: Math.max(rounds(a), rounds(b)) + 2, fixtures: games(a) + games(b) + 3 };
}

function FormatArt({ mode }: { mode: Mode }) {
  const cell = (bg: string, key: number | string) => <span key={key} style={{ width: 14, height: 12, background: bg, border: '2px solid var(--ink)' }} />;
  return (
    <span aria-hidden="true" style={{ height: 96, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, border: '2px solid var(--ink)', background: 'repeating-linear-gradient(90deg, var(--pitch) 0 28px, var(--pitch-2) 28px 56px)' }}>
      {mode === 'league' && (
        <span style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 14px)', gap: 2 }}>
          {Array.from({ length: 20 }, (_, i) => cell(i % 5 === 0 ? 'var(--ink)' : [3, 7, 9, 13].includes(i) ? 'var(--gold)' : 'var(--card)', i))}
        </span>
      )}
      {mode === 'tournament' && (
        <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
          <span className="stack" style={{ gap: 4 }}>{[0, 1, 2, 3].map((i) => <span key={i} style={{ width: 26, height: 10, background: 'var(--card)', border: '2px solid var(--ink)' }} />)}</span>
          <span className="stack" style={{ gap: 18 }}>{[0, 1].map((i) => <span key={i} style={{ width: 26, height: 10, background: 'var(--card)', border: '2px solid var(--ink)' }} />)}</span>
          <Sprite src="trophy.png" w={28} h={32} />
        </span>
      )}
      {mode === 'quick' && (
        <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
          <Sprite src="/brand/ball.png" w={30} h={30} />
          {[0, 1, 2].map((i) => <span key={i} style={{ width: 14, height: 10, background: 'var(--card)', border: '2px solid var(--ink)' }} />)}
          <Icon name="bolt" size={26} color="var(--gold)" />
        </span>
      )}
    </span>
  );
}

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
  useRequireManager(userId);
  const router = useRouter();
  const [step, setStep] = useState<1 | 2>(1);
  const [name, setName] = useState('DRAF-TLE game');
  const [mode, setMode] = useState<Mode>('league');
  const [players, setPlayers] = useState(4);
  const [budget, setBudget] = useState(400);
  const [customBudget, setCustomBudget] = useState(false);
  const [squad, setSquad] = useState(18);
  const [timer, setTimer] = useState(45);
  const [club, setClub] = useState(emptyClub());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bots, setBots] = useState(0);
  const [me, setMe] = useState<Look | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    const sb = createClient();
    sb.rpc('reserve_lobby_code').then(({ data }) => setCode((data as string | null) ?? null));
    sb.from('profiles').select('manager_look').eq('id', userId).maybeSingle().then(({ data }) => setMe(asLook(data?.manager_look)));
    sb.from('clubs').select('id', { count: 'exact', head: true }).eq('owner_id', userId)
      .then(({ count }) => setName((v) => (v === 'DRAF-TLE game' ? `DRAF-TLE game #${(count ?? 0) + 1}` : v)));
  }, [userId]);

  const addBot = () => { if (bots + 1 < 8) { setBots(bots + 1); if (bots + 2 > players) setPlayers(bots + 2); } };
  const removeBot = () => setBots(Math.max(0, bots - 1));
  const setManagers = (n: number) => { setPlayers(n); if (bots > n - 1) setBots(n - 1); };
  const { days, fixtures } = schedule(mode, players);
  const picks = players * squad;
  const draftMins = Math.ceil((picks - bots * squad) * timer / 60);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { data, error } = await createClient().rpc('create_game', {
      p_name: name.trim() || 'DRAF-TLE game',
      p_mode: mode,
      p_club_name: club.name,
      p_club_short: club.short,
      p_primary_color: club.primary,
      p_secondary_color: club.secondary,
      p_home_ground: club.ground || null,
      p_min_players: players,
      p_budget_m: Math.min(10000, Math.max(50, budget)),
      p_squad_size: squad,
      p_pick_seconds: timer,
      p_bots: bots,
      p_lobby_code: code,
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

  const link = typeof window !== 'undefined' && code ? `${window.location.origin}/join?code=${code}` : '';
  async function copy(text: string, what: string) {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(what);
    setTimeout(() => setCopied(null), 1600);
  }
  async function share() {
    if (navigator.share) await navigator.share({ title: name, text: `Join ${name} on DRAF-TLE`, url: link }).catch(() => {});
    else copy(link, 'Invite link copied');
  }
  function joinOther(e: React.FormEvent) {
    e.preventDefault();
    const m = joinCode.toUpperCase().match(/DRFT-[A-Z0-9]{3}/);
    router.push(`/join?code=${encodeURIComponent(m ? m[0] : joinCode.trim().toUpperCase())}`);
  }

  const seats = Array.from({ length: players }, (_, i) => i);
  return (
    <>
      <TopBar right={<CloseLink />} />
      <main className="page" style={{ paddingTop: 40 }}>
        <Steps at={1} />
        <h1 className="title" style={{ marginBottom: 28, fontSize: 52 }}>New game</h1>
        <form onSubmit={(e) => { e.preventDefault(); setStep(2); }} className="grid-main" style={{ gridTemplateColumns: 'minmax(0, 1fr) 400px', gap: 40 }}>
          <div className="stack" style={{ gap: 26, minWidth: 0 }}>
            <div className="field">
              <label htmlFor="game-name">Game name</label>
              <div className="input"><input id="game-name" className="px" style={{ fontSize: 20 }} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></div>
            </div>
            <div className="field">
              <span className="lbl">Format</span>
              <div role="radiogroup" aria-label="Format" className="ng-formats">
                {MODES.map((m) => {
                  const on = m.id === mode;
                  return (
                    <button key={m.id} type="button" role="radio" aria-checked={on} onClick={() => setMode(m.id)} className="ng-format">
                      <FormatArt mode={m.id} />
                      <span className="px" style={{ fontSize: 24 }}>{m.name}</span>
                      <span className="stack" style={{ gap: 4 }}>
                        {m.lines.map((l) => <span key={l} className="row" style={{ gap: 8, fontSize: 14, flexWrap: 'nowrap' }}><Icon name="check" size={12} color="var(--pitch)" />{l}</span>)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="field">
              <span className="lbl">Rules</span>
              <div className="panel shadow" style={{ padding: '0 20px' }}>
                <SettingRow label="Managers">
                  <div className="seg" style={{ width: 200, marginLeft: 'auto' }}>
                    <button type="button" aria-label="Fewer managers" onClick={() => setManagers(Math.max(4, players - 1))}>-</button>
                    <span className="px" style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, borderRight: '2px solid var(--ink)' }}>{players}</span>
                    <button type="button" aria-label="More managers" onClick={() => setManagers(Math.min(8, players + 1))}>+</button>
                  </div>
                </SettingRow>
                <SettingRow label="Budget">
                  <div className="stack" style={{ gap: 10 }}>
                    <div className="seg" role="group" aria-label="Budget">
                      {[300, 400, 500].map((v) => (
                        <button key={v} type="button" aria-pressed={!customBudget && budget === v} onClick={() => { setCustomBudget(false); setBudget(v); }}>£{v}M</button>
                      ))}
                      <button type="button" aria-pressed={customBudget} onClick={() => setCustomBudget(true)}>Custom</button>
                    </div>
                    {customBudget && (
                      <div className="input" style={{ maxWidth: 220 }}>
                        <input type="number" aria-label="Custom budget in millions of pounds" className="mono" min={50} max={10000} step={10} value={budget}
                          onChange={(e) => setBudget(Math.round(Number(e.target.value) || 0))}
                          onBlur={() => setBudget((b) => Math.min(10000, Math.max(50, b)))} />
                        <span className="mono muted">M</span>
                      </div>
                    )}
                  </div>
                </SettingRow>
                <SettingRow label="Squad size"><Seg label="Squad size" options={[14, 16, 18]} value={squad} onChange={setSquad} /></SettingRow>
                <SettingRow label="Pick timer"><Seg label="Pick timer" options={[30, 45, 60]} value={timer} onChange={setTimer} fmt={(v) => `${v}s`} /></SettingRow>
                <SettingRow label="Draft">
                  <div className="seg" role="group" aria-label="Draft">
                    <button type="button" aria-pressed="true">Snake</button>
                    <button type="button" disabled style={{ color: 'var(--ink-2)', display: 'inline-flex', gap: 8, alignItems: 'center', justifyContent: 'center' }}><Icon name="lock" size={12} /> Auction</button>
                  </div>
                </SettingRow>
              </div>
            </div>
          </div>

          <div className="stack ng-side" style={{ gap: 20 }}>
          <aside className="ng-ticket">
            <div style={{ background: 'var(--ink)', color: 'var(--card)', padding: '18px 22px 20px' }}>
              <span className="tag" style={{ background: 'var(--red)', color: 'var(--on-red)' }}>{MODES.find((m) => m.id === mode)?.name}</span>
              <div className="px" style={{ fontSize: 30, lineHeight: 1.1, marginTop: 10, overflowWrap: 'anywhere' }}>{name || 'DRAF-TLE game'}</div>
            </div>
            {code && (
              <div className="row" style={{ padding: '14px 22px', gap: 10, borderBottom: '2px dashed var(--ground-3)', flexWrap: 'nowrap' }}>
                <span className="stack" style={{ gap: 2, flex: 1 }}>
                  <span className="lbl">Game code</span>
                  <span className="px" style={{ fontSize: 28, letterSpacing: '.06em', lineHeight: 1 }}>{code}</span>
                </span>
                <button type="button" className="btn small" onClick={() => copy(code, 'Code copied')} aria-label="Copy code"><Icon name="copy" size={12} /> Copy</button>
                <button type="button" className="btn small" onClick={share} aria-label="Share invite"><Icon name="share" size={12} /> Share</button>
              </div>
            )}
            <div style={{ padding: '16px 22px 18px' }}>
              <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
                <span className="lbl">Managers</span>
                <span className="px" style={{ fontSize: 16 }}>{1 + bots} / {players}</span>
              </div>
              <div className="ng-seats">
                {seats.map((i) => {
                  if (i === 0) return (
                    <span key={i} className="ng-seat"><Figurine look={me} size={72} label="You" /><span className="lbl" style={{ fontSize: 9 }}>You</span></span>
                  );
                  if (i <= bots) return (
                    <button key={i} type="button" className="ng-seat" onClick={i === bots ? removeBot : undefined} aria-label={i === bots ? `Remove bot ${i}` : `Bot ${i}`} title={i === bots ? 'Remove' : undefined}>
                      <Figurine look={BOT_LOOKS[(i - 1) % BOT_LOOKS.length]} size={72} />
                      <span className="lbl row" style={{ fontSize: 9, gap: 4 }}><Icon name="bot" size={9} /> Bot {i}</span>
                    </button>
                  );
                  if (i === bots + 1) return (
                    <button key={i} type="button" className="ng-seat" onClick={addBot} aria-label="Add bot">
                      <span className="ng-open"><Icon name="plus" size={14} /><Icon name="bot" size={14} /></span>
                      <span className="lbl" style={{ fontSize: 9 }}>Add bot</span>
                    </button>
                  );
                  return (
                    <span key={i} className="ng-seat"><span className="ng-open" style={{ opacity: 0.5 }}><Icon name="user" size={14} /></span><span className="lbl" style={{ fontSize: 9, color: 'var(--ground-3)' }}>Open</span></span>
                  );
                })}
              </div>
            </div>
            <div className="ng-stats">
              {([[days, 'Matchdays'], [fixtures, 'Fixtures'], [picks, 'Picks'], [`£${budget}M`, 'Budget'], [squad, 'Squad'], [`${draftMins}m`, 'Draft max']] as const).map(([v, l], i) => (
                <div key={l} className="stack" style={{ gap: 4, padding: '12px 16px', borderLeft: i % 3 ? '2px dashed var(--ground-3)' : 0, borderTop: '2px dashed var(--ground-3)' }}>
                  <span className="px" style={{ fontSize: 26, color: l === 'Budget' ? 'var(--red)' : 'var(--ink)' }}>{v}</span>
                  <span className="lbl" style={{ fontSize: 9 }}>{l}</span>
                </div>
              ))}
            </div>
            <div style={{ padding: 20, borderTop: '2px dashed var(--ground-3)' }}>
              <button type="submit" className="btn primary large full" style={{ justifyContent: 'center' }}>Next: your club <Icon name="arrow" size={16} /></button>
            </div>
          </aside>
          <div className="panel" style={{ padding: 16 }}>
            <label htmlFor="join-code" className="lbl" style={{ display: 'block', marginBottom: 8 }}>Have a code? Join a game</label>
            <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
              <div className="input" style={{ flex: 1 }}>
                <input id="join-code" className="mono" placeholder="DRFT-7K2" value={joinCode} maxLength={20} onChange={(e) => setJoinCode(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') joinOther(e); }} />
              </div>
              <button type="button" className="btn" onClick={joinOther} disabled={!joinCode.trim()}><Icon name="hash" size={14} /> Join</button>
            </div>
          </div>
          </div>
        </form>
      </main>
      {copied && <div className="toast" role="status">{copied}</div>}
    </>
  );
}
