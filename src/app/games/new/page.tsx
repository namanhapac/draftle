'use client';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireManager, useRequireUser } from '@/lib/hooks/useUser';
import { clubArgs, saveClubIdentity, useClubDraft, useSavedClubs } from '@/components/ClubEditor';
import { PixelGrid } from '@/components/PixelGrid';
import { crestGrid } from '@/lib/club-look';
import { CodeBox } from '@/components/CodeBox';
import { TO_GAMES, TopBar } from '@/components/shell';
import { Loader, Icon } from '@/components/ui';
import { Figurine } from '@/components/Figurine';
import { asLook } from '@/lib/kit';
import { REGION_LABEL, regionGuess } from '@/lib/region';
import { TEST_ENGINE_OPEN } from '@/lib/test-engine';

type Mode = 'league' | 'tournament' | 'quick';
const MODES: { id: Mode; name: string; facts: string[]; bg: string }[] = [
  { id: 'league', name: 'League', facts: ['4–8 managers', 'Most points wins'], bg: 'var(--navy)' },
  { id: 'tournament', name: 'Tournament', facts: ['4–8 managers', 'Groups', 'Knockouts'], bg: 'var(--pitch)' },
  { id: 'quick', name: 'Quick game', facts: ['1v1', 'Friend or bot', 'One match'], bg: 'var(--red)' },
];
const DEFAULTS: Record<Mode, { budget: number; squad: number; timer: number }> = {
  league: { budget: 400, squad: 18, timer: 45 }, tournament: { budget: 400, squad: 18, timer: 45 }, quick: { budget: 300, squad: 14, timer: 30 },
};
const SQUADS: Record<Mode, number[]> = { league: [14, 16, 18], tournament: [14, 16, 18], quick: [11, 14, 16] };
const TIMERS: Record<Mode, number[]> = { league: [30, 45, 60], tournament: [30, 45, 60], quick: [15, 30, 45] };
const BOT_TONES = ['var(--navy)', 'var(--gold)', 'var(--pitch)', 'var(--card)', 'var(--red)'];

function Shirt({ fill, band }: { fill: string; band?: string }) {
  return (
    <svg width="72" height="58" viewBox="0 0 24 19" shapeRendering="crispEdges" aria-hidden="true">
      <path d="M7 0h10l7 5-3 4-3-2v12H6V7L3 9 0 5z" fill={fill} stroke="var(--ink)" strokeWidth="1" />
      {band ? <path d="M6 7h12v3H6z" fill={band} /> : <path d="M10 0h4l-2 3z" fill="var(--card)" />}
    </svg>
  );
}

function FormatArt({ mode, bg }: { mode: Mode; bg: string }) {
  return (
    <span aria-hidden="true" className="fmt-art" style={{ background: `repeating-linear-gradient(90deg, ${bg} 0 30px, color-mix(in srgb, ${bg} 86%, #fff) 30px 60px)` }}>
      {mode === 'league' && (
        <span style={{ display: 'flex', flexDirection: 'column', gap: 4, width: 200 }}>
          {[42, 38, 31, 27, 19].map((pts, i) => (
            <span key={i} style={{ display: 'grid', gridTemplateColumns: '18px 16px 1fr 26px', alignItems: 'center', gap: 6, height: 18, padding: '0 6px', background: i ? 'var(--card)' : 'var(--ink)', border: '2px solid var(--ink)' }}>
              <span className="px" style={{ fontSize: 12, color: i ? 'var(--ink)' : 'var(--gold)' }}>{i + 1}</span>
              <span style={{ width: 12, height: 12, background: ['var(--red)', 'var(--navy)', 'var(--gold)', 'var(--pitch)', 'var(--card)'][i], border: '2px solid var(--ink)' }} />
              <span style={{ height: 6, width: `${[100, 88, 70, 58, 38][i]}%`, background: i ? '#B9AD95' : 'var(--gold)' }} />
              <span className="px" style={{ fontSize: 12, textAlign: 'right', color: i ? 'var(--ink)' : 'var(--gold)' }}>{pts}</span>
            </span>
          ))}
        </span>
      )}
      {mode === 'tournament' && (
        <svg width="220" height="120" viewBox="0 0 55 30" shapeRendering="crispEdges">
          <g fill="var(--card)" stroke="var(--ink)" strokeWidth="1">
            {[2, 9, 17, 24].map((y) => <rect key={y} x="1" y={y} width="9" height="4" />)}
            <rect x="17" y="5.5" width="9" height="4" fill="var(--gold)" /><rect x="17" y="20.5" width="9" height="4" />
          </g>
          <g fill="var(--card)">
            <rect x="10" y="4" width="3" height="1" /><rect x="10" y="11" width="3" height="1" /><rect x="12" y="4" width="1" height="8" /><rect x="12" y="7" width="5" height="1" />
            <rect x="10" y="19" width="3" height="1" /><rect x="10" y="26" width="3" height="1" /><rect x="12" y="19" width="1" height="8" /><rect x="12" y="22" width="5" height="1" />
            <rect x="26" y="7" width="3" height="1" /><rect x="26" y="22" width="3" height="1" /><rect x="28" y="7" width="1" height="16" /><rect x="28" y="15" width="6" height="1" />
          </g>
          <g fill="var(--gold)">
            <rect x="36" y="8" width="14" height="2" /><rect x="37" y="10" width="12" height="5" /><rect x="34" y="9" width="2" height="4" /><rect x="50" y="9" width="2" height="4" /><rect x="38" y="15" width="10" height="2" />
          </g>
          <rect x="41" y="17" width="4" height="4" fill="#C98A14" /><rect x="38" y="21" width="10" height="3" fill="var(--ink)" /><rect x="40" y="10" width="2" height="4" fill="#FFF7E8" />
        </svg>
      )}
      {mode === 'quick' && (
        <span className="row" style={{ gap: 14, flexWrap: 'nowrap' }}>
          <Shirt fill="var(--red)" />
          <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
            <Icon name="bolt" size={30} color="var(--gold)" />
            <span className="px" style={{ fontSize: 26, color: 'var(--card)' }}>VS</span>
          </span>
          <Shirt fill="var(--card)" band="var(--navy)" />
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
const MODE_BG: Record<Mode, string> = { league: 'var(--navy)', tournament: 'var(--pitch)', quick: 'var(--red)' };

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
  // The tab lives in the URL: Next keeps this page alive, so a tab held in state
  // could open Join for someone who pressed New game.
  const tab = params.get('tab') === 'new' ? 'new' : 'join';
  const setTab = (t: 'join' | 'new') => router.replace(t === 'new' ? '/games/new?tab=new' : '/games/new', { scroll: false });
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
  const [mode, setModeRaw] = useState<Mode>('league');
  const [isPublic, setPublic] = useState(false);
  const [budget, setBudget] = useState(400);
  const [squad, setSquad] = useState(18);
  const [timer, setTimer] = useState(45);
  const [seats, setSeats] = useState(6);
  const [fillBots, setFillBots] = useState(false);
  const [legs, setLegs] = useState<1 | 2>(2);
  const [knockout, setKnockout] = useState<'semis' | 'final'>('semis');
  const [opp, setOpp] = useState<'friend' | 'bot'>('friend');
  const [botLevel, setBotLevel] = useState<'easy' | 'normal' | 'hard'>('normal');
  const [talks, setTalks] = useState(true);
  const [injured, setInjured] = useState(true);
  const [testEngine, setTestEngine] = useState(false);
  const setMode = (m: Mode) => { setModeRaw(m); setBudget(DEFAULTS[m].budget); setSquad(DEFAULTS[m].squad); setTimer(DEFAULTS[m].timer); };
  const vsBot = mode === 'quick' && opp === 'bot';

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
      p_min_players: mode === 'quick' ? 2 : 4, p_budget_m: budget, p_squad_size: squad, p_pick_seconds: timer, p_bots: vsBot ? 1 : 0,
    });
    if (error) { setBusy(false); return setErr(error.message); }
    const rules = await sb.rpc('update_game_rules', {
      p_game_id: data.id, p_max_players: mode === 'quick' ? null : seats, p_fill_bots: mode !== 'quick' && fillBots,
      p_legs: legs, p_knockout: knockout, p_bot_level: botLevel,
    });
    if (rules.error) { setBusy(false); return setErr(rules.error.message); }
    if (!talks) await sb.rpc('set_team_talks', { p_game_id: data.id, p_on: false });
    if (!injured) {
      const inj = await sb.rpc('set_injured_players', { p_game_id: data.id, p_on: false });
      if (inj.error) { setBusy(false); return setErr(inj.error.message); }
    }
    if (staff && testEngine) {
      const engine = await sb.rpc('set_test_engine', { p_game_id: data.id, p_on: true });
      if (engine.error) { setBusy(false); return setErr(engine.error.message); }
    }
    if (!vsBot) await sb.rpc('set_lobby_public', { p_game_id: data.id, p_public: isPublic, p_region: regionGuess() });
    // the look is cosmetic: a failed save still lets you into the game
    if (userId) await saveClubIdentity(data.id, userId, club);
    if (vsBot) {
      const start = await sb.rpc('start_draft', { p_game_id: data.id });
      if (start.error) { setBusy(false); return setErr(start.error.message); }
    }
    router.replace(`/games/${data.id}`);
  }

  async function join(l: OpenLobby) {
    if (!club) return;
    setBusy(true);
    setErr(null);
    const { data, error } = await createClient().rpc('join_game', { p_lobby_code: l.lobby_code, ...clubArgs(club) });
    if (error) { setBusy(false); load(); return setErr(error.message); }
    if (userId) await saveClubIdentity(data.id, userId, club);
    router.replace(`/games/${data.id}`);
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

  if (!userId) return <><TopBar back={TO_GAMES} /><Loader /></>;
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
      <TopBar back={TO_GAMES} right={
        <span className="row" style={{ gap: 16 }}>
          {staff && online != null && (
            <span className="row" title="Staff only" style={{ gap: 8, padding: '4px 8px 4px 4px', border: '2px dashed var(--ink-2)', borderRadius: 4 }}>
              <span className="tag" style={{ background: 'var(--gold)', color: 'var(--ink)' }}><Icon name="lock" size={10} /> Admin</span>
              <span className="mono" style={{ fontSize: 13 }}>{online} online</span>
            </span>
          )}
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
              <div role="radiogroup" aria-label="Format" className="fmt-cards">
                {MODES.map((m) => {
                  const on = m.id === mode;
                  return (
                    <button key={m.id} type="button" role="radio" aria-checked={on} onClick={() => setMode(m.id)} className="fmt-card">
                      <FormatArt mode={m.id} bg={m.bg} />
                      <span className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                        <span className="px" style={{ fontSize: 24, whiteSpace: 'nowrap' }}>{m.name}</span>
                        {on && <Icon name="check" size={18} color="var(--red)" />}
                      </span>
                      <span className="row" style={{ gap: 6 }}>
                        {m.facts.map((f) => <span key={f} className="tag fmt-fact">{f}</span>)}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="ng-grid">
                <section className="ng-settings" aria-label="Settings">
                  <div className="ng-settings-head px">{MODES.find((m) => m.id === mode)!.name} settings</div>
                  <div style={{ padding: '4px 18px 8px' }}>
                    {mode === 'quick' && (
                      <>
                        <div className="ng-set"><span className="ng-set-k">Opponent</span>
                          <div className="row" style={{ gap: 12, flexWrap: 'nowrap' }}>
                            <button type="button" className="ng-opp" aria-pressed={opp === 'friend'} onClick={() => setOpp('friend')}><Icon name="user" size={22} /><span className="px" style={{ fontSize: 20 }}>A friend</span></button>
                            <button type="button" className="ng-opp" aria-pressed={opp === 'bot'} onClick={() => setOpp('bot')}><Icon name="bot" size={22} /><span className="px" style={{ fontSize: 20 }}>A bot</span></button>
                          </div>
                        </div>
                        {opp === 'bot' && (
                          <div className="ng-set"><span className="ng-set-k">Bot level</span>
                            <Seg label="Bot level" value={botLevel} onChange={setBotLevel} options={[['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']]} />
                          </div>
                        )}
                      </>
                    )}
                    {mode !== 'quick' && (
                      <>
                        <div className="ng-set"><span className="ng-set-k">Managers</span>
                          <Seg<number> label="Managers" value={seats} onChange={setSeats} options={[4, 5, 6, 7, 8].map((n) => [n, String(n)] as [number, string])} />
                        </div>
                        <div className="ng-set"><span className="ng-set-k">Empty seats</span>
                          <div className="seg" role="group" aria-label="Empty seats">
                            <button type="button" aria-pressed={!fillBots} onClick={() => setFillBots(false)}><Icon name="clock" size={12} /> Wait for people</button>
                            <button type="button" aria-pressed={fillBots} onClick={() => setFillBots(true)}><Icon name="bot" size={12} /> Fill with bots</button>
                          </div>
                        </div>
                      </>
                    )}
                    {mode === 'league' && (
                      <div className="ng-set"><span className="ng-set-k">Rounds</span>
                        <Seg<number> label="Rounds" value={legs} onChange={(v) => setLegs(v as 1 | 2)} options={[[2, 'Home and away'], [1, 'Once each']]} />
                      </div>
                    )}
                    {mode === 'tournament' && (
                      <div className="ng-set"><span className="ng-set-k">Knockouts</span>
                        <Seg label="Knockouts" value={knockout} onChange={setKnockout} options={[['semis', 'Semis + final'], ['final', 'Final only']]} />
                      </div>
                    )}
                    <div className="ng-set"><span className="ng-set-k">Budget</span>
                      <Seg<number> label="Budget" value={budget} onChange={setBudget} options={[200, 300, 400, 500].map((v) => [v, `£${v}M`] as [number, string])} />
                    </div>
                    <div className="ng-set"><span className="ng-set-k">Squad size</span>
                      <Seg<number> label="Squad size" value={squad} onChange={setSquad} options={SQUADS[mode].map((v) => [v, String(v)] as [number, string])} />
                    </div>
                    <div className="ng-set"><span className="ng-set-k">Pick timer</span>
                      <Seg<number> label="Pick timer" value={timer} onChange={setTimer} options={TIMERS[mode].map((v) => [v, `${v}s`] as [number, string])} />
                    </div>
                    <div className="ng-set"><span className="ng-set-k">Team talks</span>
                      <Seg<string> label="Team talks" value={talks ? 'on' : 'off'} onChange={(v) => setTalks(v === 'on')} options={[['on', 'On'], ['off', 'Off']]} />
                    </div>
                    <div className="ng-set"><span className="ng-set-k">Injured players</span>
                      <Seg<string> label="Injured players" value={injured ? 'on' : 'off'} onChange={(v) => setInjured(v === 'on')} options={[['on', 'Can play'], ['off', "Can't play"]]} />
                    </div>
                    {staff && TEST_ENGINE_OPEN && (
                      <div className="ng-set"><span className="ng-set-k">Engine&nbsp; <span className="tag" style={{ background: 'var(--gold)', color: 'var(--ink)' }}>Staff</span></span>
                        <Seg<string> label="Engine" value={testEngine ? 'test' : 'live'} onChange={(v) => setTestEngine(v === 'test')} options={[['live', 'Live'], ['test', 'Test']]} />
                      </div>
                    )}
                  </div>
                </section>

                <div className="stack" style={{ gap: 14, position: 'sticky', top: 16 }}>
                  <section className="panel" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {playingAs}
                    {!vsBot && (
                      <div className="seg" role="group" aria-label="Lobby">
                        <button type="button" aria-pressed={isPublic} onClick={() => setPublic(true)}><Icon name="flag" size={12} /> Public</button>
                        <button type="button" aria-pressed={!isPublic} onClick={() => setPublic(false)}><Icon name="lock" size={12} /> Private</button>
                      </div>
                    )}
                    <button type="button" className="btn primary large full" disabled={busy || !club} onClick={create}>
                      {vsBot ? <><Icon name="play" size={16} /> Start the draft</> : <><Icon name="arrow" size={16} /> Open lobby</>}
                    </button>
                  </section>

                  <section className="pg-seats" aria-label={mode === 'quick' ? 'Kick-off' : 'Seats'}>
                    <span className="row" style={{ justifyContent: 'space-between' }}>
                      <span className="px" style={{ fontSize: 20, color: 'var(--card)' }}>{mode === 'quick' ? 'Kick-off' : 'Seats'}</span>
                      <span className="tag" style={{ background: 'var(--card)', color: 'var(--ink)' }}>{mode === 'quick' ? '1v1' : `1/${seats}`}</span>
                    </span>
                    {mode === 'quick' ? (
                      <div className="row" style={{ justifyContent: 'center', gap: 18, padding: '18px 0', flexWrap: 'nowrap' }}>
                        <span className="ng-side"><span className="ng-face" style={{ background: 'var(--card)' }}>{look ? <PixelGrid grid={crestGrid(look)} px={2} label="Your crest" /> : <Icon name="user" size={34} />}</span><span className="lbl" style={{ color: 'var(--card)' }}>You</span></span>
                        <span className="px" style={{ fontSize: 30, color: 'var(--gold)' }}>VS</span>
                        <span className="ng-side">
                          <span className="ng-face" style={opp === 'bot' ? { background: 'var(--navy)' } : { background: 'transparent', borderStyle: 'dashed', borderColor: 'var(--card)' }}>
                            {opp === 'bot' ? <Icon name="bot" size={34} color="var(--card)" /> : <span className="px blink" style={{ fontSize: 34, color: 'var(--card)' }}>?</span>}
                          </span>
                          <span className="lbl" style={{ color: 'var(--card)' }}>{opp === 'bot' ? `Bot · ${botLevel[0].toUpperCase()}${botLevel.slice(1)}` : '?'}</span>
                        </span>
                      </div>
                    ) : (
                      <div className="stack" style={{ gap: 6 }}>
                        {Array.from({ length: seats }, (_, k) => {
                          const you = k === 0, bot = !you && fillBots;
                          return (
                            <div key={k} className={`pg-seat${you || bot ? ' on' : ''}`}>
                              <span className="px" style={{ width: 16, fontSize: 14 }}>{k + 1}</span>
                              <span className="ng-dot" style={{ background: you ? 'var(--red)' : bot ? BOT_TONES[k % BOT_TONES.length] : 'transparent' }} />
                              <span style={{ flex: 1, fontWeight: 700, fontSize: 14 }}>{you ? (club?.name ?? 'You') : bot ? `Bot ${k}` : 'Open seat'}</span>
                              {(you || bot) && <span className="tag" style={you ? { background: 'var(--gold)', color: 'var(--ink)' } : undefined}>{you ? 'Host' : 'Bot'}</span>}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </div>
              </div>
            </>
          )}

          {tab === 'join' && (
            <>
              <div className="play-top">
                <form className="panel" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}
                  onSubmit={(e) => { e.preventDefault(); if (code.length >= 3) router.push(`/join?code=${fullCode}`); }}>
                  <span className="row" style={{ justifyContent: 'space-between' }}><span className="px" style={{ fontSize: 22 }}>Have a code?</span><Icon name="hash" size={16} /></span>
                  <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                    <CodeBox value={code} onChange={setCode} />
                    <button type="submit" className="btn primary" disabled={code.length < 3} style={{ minHeight: 56 }}><Icon name="arrow" size={14} /> Join</button>
                  </div>
                </form>
                <div className="panel dark" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <span className="row" style={{ justifyContent: 'space-between' }}><span className="px" style={{ fontSize: 22 }}>No code?</span><Icon name="bolt" size={16} color="var(--gold)" /></span>
                  <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
                    <div className="seg dark-seg" role="group" aria-label="Format" style={{ flex: 1 }}>
                      {([['any', 'Any'], ['league', 'League'], ['tournament', 'Cup'], ['quick', 'Quick']] as const).map(([v, l]) => (
                        <button key={v} type="button" aria-pressed={qm === v} onClick={() => { setQm(v); setQmNone(false); }}>{l}</button>
                      ))}
                    </div>
                    <button className="btn primary" disabled={searching || busy} onClick={quickMatch}><Icon name="bolt" size={14} /> {searching ? 'Finding' : 'Find a game'}</button>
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
                {list && !shown.length && <div className="pad"><div className="empty stack" style={{ alignItems: 'center' }}>
                  {chips.length ? 'No lobbies match' : 'No open lobbies'}
                  {chips.length
                    ? <button className="btn small" onClick={() => setFilters(NO_FILTERS)}><Icon name="x" size={12} /> Clear filters</button>
                    : <button className="btn small" onClick={() => { setPublic(true); setTab('new'); }}><Icon name="plus" size={12} /> Open one</button>}
                </div></div>}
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
  return <Suspense fallback={<TopBar back={TO_GAMES} />}><Play /></Suspense>;
}
