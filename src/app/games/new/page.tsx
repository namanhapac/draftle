'use client';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireManager, useRequireUser } from '@/lib/hooks/useUser';
import { clubArgs, saveClubIdentity, useClubDraft, useSavedClubs } from '@/components/ClubEditor';
import { PixelGrid } from '@/components/PixelGrid';
import { crestGrid } from '@/lib/club-look';
import { CloseLink, TopBar } from '@/components/shell';
import { Icon, Sprite } from '@/components/ui';
import { Figurine } from '@/components/Figurine';
import { asLook } from '@/lib/kit';
import { REGION_LABEL, regionGuess } from '@/lib/region';

type Mode = 'league' | 'tournament' | 'quick';
const MODES: { id: Mode; name: string; lines: string[] }[] = [
  { id: 'league', name: 'League', lines: ['Play every rival twice', 'Most points wins'] },
  { id: 'tournament', name: 'Tournament', lines: ['Groups, then knockouts', 'Win the final'] },
  { id: 'quick', name: 'Quick game', lines: ['1v1 with a friend or a bot', 'Draft, then one match'] },
];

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
        <span className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
          <span style={{ width: 22, height: 26, background: 'var(--red)', border: '2px solid var(--ink)' }} />
          <span className="px" style={{ fontSize: 22, color: 'var(--card)' }}>VS</span>
          <span style={{ width: 22, height: 26, background: 'var(--navy)', border: '2px solid var(--ink)' }} />
          <Icon name="bolt" size={26} color="var(--gold)" />
        </span>
      )}
    </span>
  );
}

// Play: Join game (code, quick match, open public lobbies) or New game.
// Join game opens first; ?tab=new opens New game. Your last club comes with
// you either way; the rules, bots and your club can be changed in the lobby.

interface LobbyClub { manager: string | null; bot: boolean; look: unknown; host: boolean }
interface OpenLobby {
  id: string; name: string; mode: Mode; status: 'lobby' | 'drafting'; lobby_code: string; budget_m: number; squad_size: number; pick_seconds: number;
  min_players: number; max_players: number; region: string | null; created_at: string; host: string | null; host_look: unknown; mine: boolean; clubs: LobbyClub[];
}
interface Filters { mode: Mode | 'all'; region: string; budget: number | 'all'; timer: number | 'all'; seats: boolean; drafting: boolean }
const NO_FILTERS: Filters = { mode: 'all', region: 'all', budget: 'all', timer: 'all', seats: false, drafting: true };
const MODE_SHORT: Record<Mode, string> = { league: 'League', tournament: 'Cup', quick: 'Quick' };
const MODE_BG: Record<Mode, string> = { league: 'var(--navy)', tournament: 'var(--red)', quick: 'var(--pitch)' };
const ALPHA = /[^A-HJ-NP-Z2-9]/g; // lobby codes skip 0/O/1/I

function Seg<T extends string | number>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([v, l]) => <button key={String(v)} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

function useLobbies(userId: string | null) {
  const [list, setList] = useState<OpenLobby[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    setBusy(true);
    const { data } = await createClient().rpc('list_open_lobbies');
    setList((data as OpenLobby[] | null) ?? []);
    setBusy(false);
  }, []);
  useEffect(() => {
    if (!userId) return;
    // load() only sets state after the request resolves
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    const t = setInterval(load, 20_000);
    return () => clearInterval(t);
  }, [userId, load]);
  return { list, busy, load };
}

function canJoin(l: OpenLobby) { return l.status === 'lobby' && !l.mine && l.clubs.length < l.max_players; }

function Seats({ l }: { l: OpenLobby }) {
  const show = Math.min(l.max_players, 8);
  return (
    <span className="row" style={{ gap: 2, flexWrap: 'nowrap' }}>
      {Array.from({ length: show }, (_, i) => {
        const c = l.clubs[i];
        return c
          ? <Figurine key={i} look={asLook(c.look)} size={20} label={c.manager ?? undefined} />
          : <span key={i} aria-hidden="true" style={{ width: 20, height: 20, border: '2px dashed var(--ink-2)', borderRadius: 2, opacity: 0.6 }} />;
      })}
    </span>
  );
}

function Modal({ title, onClose, width = 540, children, foot }: { title: string; onClose: () => void; width?: number; children: React.ReactNode; foot?: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-scrim" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} style={{ ['--modal-w' as string]: `${width}px` }}>
        <div className="sheet-head">
          <span className="px" style={{ fontSize: 24 }}>{title}</span>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={12} /></button>
        </div>
        <div className="stack" style={{ gap: 18, padding: 22, overflowY: 'auto' }}>{children}</div>
        {foot && <div className="row" style={{ justifyContent: 'space-between', padding: '14px 22px', borderTop: '2px solid var(--ink)', background: 'var(--card)' }}>{foot}</div>}
      </div>
    </div>
  );
}

function Play() {
  const userId = useRequireUser();
  useRequireManager(userId);
  const router = useRouter();
  const params = useSearchParams();
  const [tab, setTab] = useState<'join' | 'new'>(params.get('tab') === 'new' ? 'new' : 'join');
  const saved = useSavedClubs(userId);
  const [club] = useClubDraft(saved);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Next keeps this page alive (hidden) after you open a lobby; coming back must not find it still busy
  useEffect(() => () => setBusy(false), []);
  const [staff, setStaff] = useState(false);
  const [online, setOnline] = useState<number | null>(null);

  // New game
  const [name, setName] = useState('DRAF-TLE game');
  const [mode, setMode] = useState<Mode>('league');
  const [isPublic, setPublic] = useState(false);

  // Join game
  const [code, setCode] = useState('');
  const [qm, setQm] = useState<Mode | 'any'>('any');
  const [qmNone, setQmNone] = useState(false);
  const [searching, setSearching] = useState(false);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [draftFilters, setDraftFilters] = useState<Filters | null>(null);
  const [joining, setJoining] = useState<OpenLobby | null>(null);
  const { list, busy: loading, load } = useLobbies(userId);

  useEffect(() => {
    if (!userId) return;
    const sb = createClient();
    sb.from('clubs').select('id', { count: 'exact', head: true }).eq('owner_id', userId)
      .then(({ count }) => setName(`DRAF-TLE game #${(count ?? 0) + 1}`));
    sb.from('profiles').select('is_staff').eq('id', userId).maybeSingle().then(({ data }) => setStaff(!!data?.is_staff));
  }, [userId]);

  // Staff only: how many managers were on in the last few minutes (the server checks too).
  useEffect(() => {
    if (!staff) return;
    const sb = createClient();
    const get = () => sb.rpc('admin_online_count').then(({ data }) => setOnline(typeof data === 'number' ? data : null));
    get();
    const t = setInterval(get, 30_000);
    return () => clearInterval(t);
  }, [staff]);

  async function create() {
    if (!club) return;
    setBusy(true);
    setErr(null);
    const sb = createClient();
    const { data, error } = await sb.rpc('create_game', {
      p_name: name, p_mode: mode, ...clubArgs(club),
      p_min_players: mode === 'quick' ? 2 : 4, p_budget_m: 400, p_squad_size: mode === 'quick' ? 14 : 18, p_pick_seconds: mode === 'quick' ? 30 : 45, p_bots: 0,
    });
    if (error) { setBusy(false); return setErr(error.message); }
    await sb.rpc('set_lobby_public', { p_game_id: data.id, p_public: isPublic, p_region: regionGuess() });
    // the look is cosmetic: a failed save still lets you into the game
    if (userId) await saveClubIdentity(data.id, userId, club);
    router.push(`/games/${data.id}`);
  }

  async function join(l: OpenLobby) {
    if (!club) return;
    setBusy(true);
    setErr(null);
    const { data, error } = await createClient().rpc('join_game', { p_lobby_code: l.lobby_code, ...clubArgs(club) });
    if (error) { setBusy(false); load(); return setErr(error.message); }
    if (userId) await saveClubIdentity(data.id, userId, club);
    router.push(`/games/${data.id}`);
  }

  async function quickMatch() {
    setSearching(true);
    setQmNone(false);
    const { data } = await createClient().rpc('list_open_lobbies');
    const fresh = ((data as OpenLobby[] | null) ?? []).filter((l) => canJoin(l) && (qm === 'any' || l.mode === qm));
    const region = regionGuess();
    // fullest lobby first (it starts soonest), then your region
    fresh.sort((a, b) => b.clubs.length / b.max_players - a.clubs.length / a.max_players || Number(b.region === region) - Number(a.region === region));
    setSearching(false);
    if (fresh[0]) setJoining(fresh[0]); else setQmNone(true);
  }

  const shown = useMemo(() => (list ?? []).filter((l) =>
    (filters.mode === 'all' || l.mode === filters.mode) && (filters.region === 'all' || l.region === filters.region)
    && (filters.budget === 'all' || l.budget_m === filters.budget) && (filters.timer === 'all' || l.pick_seconds === filters.timer)
    && (!filters.seats || canJoin(l)) && (filters.drafting || l.status === 'lobby'),
  ), [list, filters]);
  const chips = [
    filters.mode !== 'all' && MODE_SHORT[filters.mode], filters.region !== 'all' && REGION_LABEL[filters.region],
    filters.budget !== 'all' && `£${filters.budget}M`, filters.timer !== 'all' && `${filters.timer}s`, filters.seats && 'Seats free', !filters.drafting && 'No drafts',
  ].filter(Boolean) as string[];

  if (!userId) return <TopBar right={<CloseLink href="/games" />} />;
  const look = club?.look;
  const fullCode = `DRFT-${code}`;

  const playingAs = (
    <span className="row" style={{ gap: 14, flexWrap: 'nowrap', minWidth: 0 }}>
      {look ? <PixelGrid grid={crestGrid(look)} px={2} label="Your crest" /> : <span style={{ width: 48, height: 52 }} />}
      <span style={{ minWidth: 0 }}>
        <span className="lbl">Playing as</span>
        <span className="px" style={{ display: 'block', fontSize: 22 }}>{club?.name ?? '…'}</span>
      </span>
      {saved?.length ? <span className="tag">Last</span> : null}
    </span>
  );

  return (
    <>
      <TopBar right={
        <span className="row" style={{ gap: 16 }}>
          {staff && online != null && (
            <span className="row" title="Staff only" style={{ gap: 8, padding: '4px 8px 4px 4px', border: '2px dashed var(--ink-2)', borderRadius: 4 }}>
              <span className="tag" style={{ background: 'var(--gold)', color: 'var(--ink)' }}><Icon name="lock" size={10} /> Admin</span>
              <span className="mono" style={{ fontSize: 13 }}>{online} online</span>
            </span>
          )}
          <CloseLink href="/games" />
        </span>
      } />
      <main className="page" style={{ maxWidth: 1180, paddingTop: 40 }}>
        <div className="row" role="tablist" aria-label="Play" style={{ gap: 8, alignItems: 'flex-end' }}>
          <button role="tab" className="play-tab" aria-selected={tab === 'join'} onClick={() => setTab('join')}><Icon name="user" size={18} /><span className="px" style={{ fontSize: 30 }}>Join game</span></button>
          <button role="tab" className="play-tab" aria-selected={tab === 'new'} onClick={() => setTab('new')}><Icon name="plus" size={18} /><span className="px" style={{ fontSize: 30 }}>New game</span></button>
        </div>
        <section className="play-body">
          {err && <div className="err" role="alert">{err}</div>}

          {tab === 'new' && (
            <>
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
              <section className="panel shadow row" style={{ padding: '16px 18px', gap: 16, justifyContent: 'space-between' }}>
                {playingAs}
                <span className="row" style={{ gap: 12 }}>
                  <span className="lbl">Lobby</span>
                  <div className="seg" role="group" aria-label="Lobby">
                    <button type="button" aria-pressed={isPublic} onClick={() => setPublic(true)}><Icon name="flag" size={12} /> Public</button>
                    <button type="button" aria-pressed={!isPublic} onClick={() => setPublic(false)}><Icon name="lock" size={12} /> Private</button>
                  </div>
                  <button type="button" className="btn primary large" disabled={busy || !club} onClick={create} style={{ minWidth: 200 }}>
                    <Icon name="arrow" size={16} /> Open lobby
                  </button>
                </span>
              </section>
            </>
          )}

          {tab === 'join' && (
            <>
              <div className="play-top">
                <form className="panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
                  onSubmit={(e) => { e.preventDefault(); if (code.length >= 3) router.push(`/join?code=${fullCode}`); }}>
                  <span className="row" style={{ justifyContent: 'space-between' }}><span className="px" style={{ fontSize: 22 }}>Have a code?</span><Icon name="hash" size={16} /></span>
                  <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                    <label className="code-box">
                      <span className="code-pre px">DRFT-</span>
                      <span className="sr-only">Lobby code</span>
                      <input className="px" value={code} autoComplete="off" spellCheck={false} maxLength={4} placeholder="····"
                        onChange={(e) => setCode(e.target.value.toUpperCase().replace(/^DRFT-?/, '').replace(ALPHA, '').slice(0, 4))}
                        onPaste={(e) => { const m = e.clipboardData.getData('text').toUpperCase().match(/DRFT-([A-Z0-9]{3,4})/); if (m) { e.preventDefault(); setCode(m[1]); } }} />
                    </label>
                    <button type="submit" className="btn primary" disabled={code.length < 3} style={{ minHeight: 56 }}><Icon name="arrow" size={14} /> Join</button>
                  </div>
                </form>
                <div className="panel dark" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <span className="row" style={{ justifyContent: 'space-between' }}><span className="px" style={{ fontSize: 22 }}>Quick match</span><Icon name="bolt" size={16} color="var(--gold)" /></span>
                  <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                    <div className="seg dark-seg" role="group" aria-label="Format" style={{ flex: 1 }}>
                      {([['any', 'Any'], ['league', 'League'], ['tournament', 'Cup'], ['quick', 'Quick']] as const).map(([v, l]) => (
                        <button key={v} type="button" aria-pressed={qm === v} onClick={() => { setQm(v); setQmNone(false); }}>{l}</button>
                      ))}
                    </div>
                    <button className="btn primary" disabled={searching || busy} onClick={quickMatch}><Icon name="bolt" size={14} /> {searching ? 'Finding' : 'Find a match'}</button>
                  </div>
                  {qmNone && (
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <span style={{ fontWeight: 700 }}>No open lobbies</span>
                      <button className="btn small" style={{ background: 'transparent', color: 'var(--ground)', borderColor: 'var(--ink-2)' }} onClick={() => { setPublic(true); setTab('new'); }}><Icon name="plus" size={12} /> Open a public one</button>
                    </div>
                  )}
                </div>
              </div>

              <section className="panel" aria-label="Open lobbies" style={{ overflow: 'hidden' }}>
                <div className="row" style={{ justifyContent: 'space-between', padding: '14px 18px', borderBottom: '2px solid var(--ink)', background: 'var(--card)' }}>
                  <span className="row" style={{ gap: 10 }}>
                    <span className="px" style={{ fontSize: 24 }}>Open lobbies</span>
                    {chips.map((c) => <span key={c} className="tag" style={{ background: 'var(--ink-2)' }}>{c}</span>)}
                  </span>
                  <span className="row" style={{ gap: 10 }}>
                    <button className="btn" onClick={() => setDraftFilters(filters)} style={chips.length ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}>
                      <Icon name="gear" size={14} /> Filters{chips.length ? ` · ${chips.length}` : ''}
                    </button>
                    <button className="btn" onClick={load} disabled={loading}><Icon name="refresh" size={14} /> Refresh</button>
                  </span>
                </div>
                <div className="lob head">
                  <span className="lbl">Lobby</span><span className="lbl">Format</span><span className="lbl">Managers</span><span className="lbl">Budget</span><span className="lbl">Rules</span><span className="lbl">Region</span><span />
                </div>
                {shown.map((l) => {
                  const full = l.clubs.length >= l.max_players;
                  return (
                    <div key={l.id} className="lob">
                      <span className="row" style={{ gap: 12, flexWrap: 'nowrap', minWidth: 0 }}>
                        <Figurine look={asLook(l.host_look)} size={36} label={l.host ?? undefined} />
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: 'block', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.name}</span>
                          <span className="muted" style={{ fontSize: 13 }}>Host {l.host ?? 'Manager'}</span>
                        </span>
                      </span>
                      <span><span className="tag" style={{ background: MODE_BG[l.mode] }}>{MODE_SHORT[l.mode]}</span></span>
                      <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><Seats l={l} /><span className="mono" style={{ fontSize: 13, fontWeight: 700 }}>{l.clubs.length}/{l.max_players}</span></span>
                      <span className="px" style={{ fontSize: 18 }}>£{l.budget_m}M</span>
                      <span className="mono muted" style={{ fontSize: 12 }}>{l.squad_size} players · {l.pick_seconds}s</span>
                      <span className="mono" style={{ fontSize: 12 }}>{REGION_LABEL[l.region ?? 'other']}</span>
                      <span style={{ textAlign: 'right' }}>
                        {l.mine ? <button className="btn small" onClick={() => router.push(`/games/${l.id}`)}><Icon name="arrow" size={12} /> Open</button>
                          : l.status === 'drafting' ? <span className="tag" style={{ background: 'var(--ink-2)' }}>Drafting</span>
                          : full ? <button className="btn small" disabled><Icon name="lock" size={12} /> Full</button>
                          : <button className="btn primary small" onClick={() => setJoining(l)}><Icon name="arrow" size={12} /> Join</button>}
                      </span>
                    </div>
                  );
                })}
                {list && !shown.length && <div className="pad"><div className="empty">No lobbies match</div></div>}
                {!list && <div className="pad"><span className="lbl">Loading</span></div>}
              </section>
            </>
          )}
        </section>
      </main>

      {draftFilters && (() => {
        const f = draftFilters, set = (p: Partial<Filters>) => setDraftFilters({ ...f, ...p });
        const n = (list ?? []).filter((l) => (f.mode === 'all' || l.mode === f.mode) && (f.region === 'all' || l.region === f.region)
          && (f.budget === 'all' || l.budget_m === f.budget) && (f.timer === 'all' || l.pick_seconds === f.timer) && (!f.seats || canJoin(l)) && (f.drafting || l.status === 'lobby')).length;
        return (
          <Modal title="Filters" onClose={() => setDraftFilters(null)} foot={<>
            <button className="btn" onClick={() => setDraftFilters({ ...NO_FILTERS })}><Icon name="x" size={12} /> Reset</button>
            <button className="btn primary" onClick={() => { setFilters(f); setDraftFilters(null); }}><Icon name="check" /> Show {n} lobbies</button>
          </>}>
            <div className="stack" style={{ gap: 8 }}><span className="lbl">Format</span>
              <Seg label="Format" value={f.mode} onChange={(mode) => set({ mode })} options={[['all', 'All'], ['league', 'League'], ['tournament', 'Cup'], ['quick', 'Quick']]} /></div>
            <div className="stack" style={{ gap: 8 }}><span className="lbl">Region</span>
              <Seg label="Region" value={f.region} onChange={(region) => set({ region })} options={[['all', 'All'], ['asia', 'Asia'], ['eu', 'Europe'], ['na', 'Americas']]} /></div>
            <div className="stack" style={{ gap: 8 }}><span className="lbl">Budget</span>
              <Seg<number | 'all'> label="Budget" value={f.budget} onChange={(budget) => set({ budget })} options={[['all', 'Any'], [200, '£200M'], [300, '£300M'], [400, '£400M'], [500, '£500M']]} /></div>
            <div className="stack" style={{ gap: 8 }}><span className="lbl">Pick timer</span>
              <Seg<number | 'all'> label="Pick timer" value={f.timer} onChange={(timer) => set({ timer })} options={[['all', 'Any'], [30, '30s'], [45, '45s'], [60, '60s']]} /></div>
            <div className="stack" style={{ gap: 8 }}><span className="lbl">Show</span>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn small" aria-pressed={f.seats} onClick={() => set({ seats: !f.seats })} style={f.seats ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}><Icon name="check" size={12} /> Seats free</button>
                <button className="btn small" aria-pressed={f.drafting} onClick={() => set({ drafting: !f.drafting })} style={f.drafting ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}><Icon name="play" size={12} /> Drafting now</button>
              </div></div>
          </Modal>
        );
      })()}

      {joining && (
        <Modal title={joining.name} onClose={() => setJoining(null)} width={520} foot={<>
          <button className="btn" onClick={() => setJoining(null)}><Icon name="x" size={12} /> Cancel</button>
          <button className="btn primary large" disabled={busy || !club} onClick={() => join(joining)}><Icon name="arrow" size={16} /> Join lobby</button>
        </>}>
          <div className="row" style={{ gap: 8 }}>
            <span className="tag" style={{ background: MODE_BG[joining.mode] }}>{MODE_SHORT[joining.mode]}</span>
            <span className="tag" style={{ background: 'var(--ink-2)' }}>£{joining.budget_m}M</span>
            <span className="tag" style={{ background: 'var(--ink-2)' }}>{joining.squad_size} players</span>
            <span className="tag" style={{ background: 'var(--ink-2)' }}>{joining.pick_seconds}s picks</span>
            <span className="tag" style={{ background: 'var(--ink-2)' }}>{REGION_LABEL[joining.region ?? 'other']}</span>
          </div>
          <div className="panel" style={{ overflow: 'hidden' }}>
            {joining.clubs.map((c, i) => (
              <div key={i} className="row" style={{ padding: '10px 14px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap' }}>
                <Figurine look={asLook(c.look)} size={32} label={c.manager ?? undefined} />
                <span style={{ flex: 1, fontWeight: 700 }}>{c.manager ?? 'Manager'}</span>
                <span className="tag" style={c.host ? { background: 'var(--gold)', color: 'var(--ink)' } : c.bot ? undefined : { background: 'var(--pitch)' }}>{c.host ? 'Host' : c.bot ? 'Bot' : 'In'}</span>
              </div>
            ))}
            <div className="row" style={{ padding: '10px 14px', background: '#f3d9c4' }}>{playingAs}</div>
          </div>
        </Modal>
      )}
    </>
  );
}

export default function PlayPage() {
  return <Suspense fallback={<TopBar right={<CloseLink href="/games" />} />}><Play /></Suspense>;
}
