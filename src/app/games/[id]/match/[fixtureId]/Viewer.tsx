'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { FRAME_HEAD, type MatchView, type ReplayMatch } from '@/lib/engine/match-view';
import { clock, describe, worthTelling } from '@/lib/engine/commentary';
import { Rng } from '@/lib/engine/rng';
import { flightAt, flightPos, hasTrail } from '@/lib/engine/flight';
import { buildPacing, goalReplays, HALFTIME_HOLD, MATCH_MINUTES, replayClock, setPieceMoments, type GoalReplay, type SetPieceMoment, type Speed } from '@/lib/engine/pacing';
import { LIVE_COLUMNS, type HalftimeChanges, type LiveRow } from '@/lib/live-shared';
import { asLook, shortName, type Look } from '@/lib/kit';
import { Result } from './Result';
import { Halftime, Lineups, makeTimeline, Pregame, TeamManagement, useLiveVt, useReplay, useServerOffset, useWatchers, Watchers, type ManageState, type Watcher } from './live';
import type { HalftimeChange } from '@/lib/live-shared';
import type { MatchEvent, TeamSheet } from '@/lib/engine/types';
import { Loader, Crest, Icon, Logo } from '@/components/ui';
import { CLUB_COLUMNS, FIXTURE_COLUMNS, stageLabel, type Club, type Fixture } from '../../types';

// Match viewer. Matches are simulated once on the server, which stores a
// compact replay (events, ball flights, every frame of positions). The browser
// downloads that and only draws it, with live text and stats; it never runs
// the engine, so old phones and laptops open a match quickly.

export interface MatchRow {
  seed: number; engine_version: string; home_sheet: TeamSheet; away_sheet: TeamSheet;
  home_score: number; away_score: number; home_pens: number | null; away_pens: number | null;
  ht_changes?: HalftimeChanges | null;
  stats: [Stat, Stat] & { shootout?: unknown }; player_lines: { id: string; name: string; team: 0 | 1; goals: number; assists: number; rating: number | null; minutes: number }[];
}
interface Stat { shots: number; onTarget: number; xg: number; corners: number; fouls: number; possession: number; yellows: number }
interface Line { at: number; end: number; lead: string; tail?: string; e: MatchEvent; tag?: RowTag; label?: string }
type RowTag = 'card-y' | 'card-r' | 'setpiece';
const TAG_LABEL: Record<RowTag, string> = { 'card-y': 'Yellow card', 'card-r': 'Red card', setpiece: 'Set piece' };

/** Highlight style for a commentary row: cards and set pieces stand out from open play. */
function rowLabel(e: MatchEvent, tag: RowTag | undefined): string | undefined {
  if (!tag) return undefined;
  if (tag !== 'setpiece') return e.kind === 'red' || e.importance >= 3 ? (e.kind === 'yellow' ? 'Second yellow' : 'Red card') : TAG_LABEL[tag];
  return e.kind === 'penalty' ? 'Penalty' : e.kind === 'corner' ? 'Corner' : 'Free kick';
}
function rowTag(e: MatchEvent): RowTag | undefined {
  if (e.kind === 'yellow') return e.importance >= 3 ? 'card-r' : 'card-y';
  if (e.kind === 'red') return 'card-r';
  if (e.kind === 'foul' || e.kind === 'corner' || e.kind === 'penalty') return 'setpiece';
  return undefined;
}
const SP_LABEL = { freekick: 'Free kick', penalty: 'Penalty', corner: 'Corner' } as const;

const KEY = ['kickoff', 'halftime', 'fulltime'];
const noEmoji = (s: string) => s.replace(/\p{Extended_Pictographic}\uFE0F?/gu, '').replace(/\s{2,}/g, ' ').trim();

function hexDist(a: string, b: string) {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}

/** A match handed in up front (the staff screen viewer): nothing loads, nothing is sent. */
export interface DemoMatch { fixture: Fixture; clubs: [Club, Club]; row: MatchRow | null; live: LiveRow | null; watchers: Watcher[] }

export function Viewer({ gameId, fixtureId, userId, demo }: { gameId: string; fixtureId: string; userId: string; demo?: DemoMatch }) {
  const supabase = useMemo(() => createClient(), []);
  const [fixture, setFixture] = useState<Fixture | null>(demo?.fixture ?? null);
  const [clubs, setClubs] = useState<[Club, Club] | null>(demo?.clubs ?? null);
  const [row, setRow] = useState<MatchRow | null>(demo?.row ?? null);
  const [live, setLive] = useState<LiveRow | null>(demo?.live ?? null);
  const [loaded, setLoaded] = useState(!!demo);
  const [err, setErr] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [myName, setMyName] = useState<string | null>(null);
  const [myLook, setMyLook] = useState<Look | null>(null);
  const [talksOn, setTalksOn] = useState(true);
  const [showResult, setShowResult] = useState(false);
  const offset = useServerOffset();

  const load = useCallback(async () => {
    const { data: f } = await supabase.from('fixtures').select(FIXTURE_COLUMNS).eq('id', fixtureId).maybeSingle();
    if (!f) return setErr('Match not found, or you are not in this game.');
    setFixture(f as Fixture);
    const [{ data: cs }, { data: lv }, { data: g }] = await Promise.all([
      supabase.from('clubs').select(CLUB_COLUMNS).in('id', [f.home_club_id, f.away_club_id]),
      supabase.from('live_matches').select(LIVE_COLUMNS).eq('fixture_id', fixtureId).maybeSingle(),
      supabase.from('games').select('team_talks').eq('id', gameId).maybeSingle(),
    ]);
    setTalksOn(g?.team_talks !== false);
    const h = cs?.find((c) => c.id === f.home_club_id);
    const a = cs?.find((c) => c.id === f.away_club_id);
    if (h && a) setClubs([h as Club, a as Club]);
    setLive((lv as LiveRow | null) ?? null);
    if (f.status === 'played') {
      const { data } = await supabase.from('matches').select('*').eq('fixture_id', fixtureId).maybeSingle();
      if (data) setRow(data as MatchRow);
    }
    setLoaded(true);
  }, [supabase, fixtureId]);

  const isDemo = !!demo;
  useEffect(() => {
    if (isDemo) return;
    // load() only sets state after its queries resolve
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    supabase.from('profiles').select('display_name, manager_look').eq('id', userId).maybeSingle().then(({ data }) => { setMyName(shortName(data?.display_name ?? 'Manager')); setMyLook(asLook(data?.manager_look)); });
    // Re-read the live row: Realtime leaves out big unchanged columns (the team sheets).
    // Reads can come back out of order (a pause and a play a second apart), so only the
    // newest one counts; an older answer would leave this screen paused or on an old anchor.
    let asked = 0;
    const reread = async () => {
      const n = ++asked;
      const { data } = await supabase.from('live_matches').select(LIVE_COLUMNS).eq('fixture_id', fixtureId).maybeSingle();
      if (data && n === asked) setLive(data as LiveRow);
    };
    const ch = supabase
      .channel(`match:${fixtureId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_matches', filter: `fixture_id=eq.${fixtureId}` }, reread)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fixtures', filter: `id=eq.${fixtureId}` }, load)
      // after a dropped connection Realtime doesn't replay what was missed: catch up
      .subscribe((status) => { if (status === 'SUBSCRIBED') reread(); });
    // a hidden tab can miss updates too, and a slow safety net covers anything else
    const onShow = () => { if (document.visibilityState === 'visible') reread(); };
    document.addEventListener('visibilitychange', onShow);
    const tick = setInterval(reread, 15_000);
    return () => { supabase.removeChannel(ch); document.removeEventListener('visibilitychange', onShow); clearInterval(tick); };
  }, [supabase, fixtureId, userId, load, isDemo]);

  const mySide: 'home' | 'away' | null = clubs ? (clubs[0].owner_id === userId ? 'home' : clubs[1].owner_id === userId ? 'away' : null) : null;
  const me = useMemo<Watcher | null>(() => (myName ? { uid: userId, name: myName, role: mySide ?? 'spectator' } : null), [userId, myName, mySide]);
  const liveWatchers = useWatchers(supabase, fixtureId, demo ? null : me);
  const watchers = demo?.watchers ?? liveWatchers;

  const act = useCallback(async (action: string, extra: Record<string, unknown> = {}, quiet = false) => {
    if (isDemo) return true;
    if (!quiet) { setBusy(true); setActionErr(null); }
    const res = await fetch(`/api/fixtures/${fixtureId}/live`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }) });
    const body = await res.json().catch(() => ({}));
    if (!quiet) { setBusy(false); if (!res.ok) setActionErr(body.error ?? 'Something went wrong'); }
    return res.ok;
  }, [fixtureId, isDemo]);

  const appbar = (
    <header className="appbar">
      <Link href={`/games/${gameId}`} className="bar-home"><Icon name="back" size={12} /> <Logo size={15} /></Link>
      <span style={{ fontWeight: 700 }}>Match</span>
      {live && ['first_half', 'halftime', 'second_half'].includes(live.phase) && <span className="tag" style={{ marginLeft: 'auto', background: 'var(--red)' }}>Live</span>}
    </header>
  );

  if (err && !fixture) return <>{appbar}<div className="narrow"><div className="empty">{err}</div></div></>;
  if (!loaded || !fixture || !clubs) return <>{appbar}<Loader /></>;

  const phase = live?.phase;
  const inPlay = phase === 'first_half' || phase === 'halftime' || phase === 'second_half';

  if (inPlay && live?.seed != null) {
    return <>{appbar}<LiveMatch live={live} clubs={clubs} fixture={fixture} mySide={mySide} offset={offset} watchers={watchers} act={act} busy={busy} actionErr={actionErr} talksOn={talksOn} look={myLook} /></>;
  }

  if (fixture.status !== 'played') {
    const myClub = mySide === 'home' ? clubs[0] : mySide === 'away' ? clubs[1] : null;
    return (
      <>
        {appbar}
        <div className="page" style={{ maxWidth: 980 }}>
          <div style={{ textAlign: 'center', marginBottom: 24 }}><span className="lbl">{stageLabel(fixture)}</span></div>
          <div className="grid-main" style={{ gridTemplateColumns: 'minmax(0, 1fr) 280px' }}>
            <Pregame clubs={clubs} live={live} mySide={mySide} myLineupSet={(myClub?.starting_xi?.length ?? 0) === 11} busy={busy || fixture.status === 'playing'}
              onReady={() => act('ready')} onUnready={() => act('unready')} err={actionErr} />
            <Watchers list={watchers} clubs={clubs} />
          </div>
        </div>
      </>
    );
  }

  if (!row) return <>{appbar}<Loader label="Loading match" /></>;
  if (showResult) return <>{appbar}<Result gameId={gameId} fixture={fixture} pair={clubs} userId={userId} onBack={() => setShowResult(false)} /></>;
  return <>{appbar}<Replay row={row} clubs={clubs} fixture={fixture} atEnd={phase === 'done'} watchers={watchers} onContinue={isDemo ? undefined : () => { setShowResult(true); window.scrollTo(0, 0); }} /></>;
}

/** A played match, from its stored replay. */
function Replay({ row, clubs, fixture, atEnd, watchers, onContinue }: { row: MatchRow; clubs: [Club, Club]; fixture: Fixture; atEnd: boolean; watchers: Watcher[]; onContinue?: () => void }) {
  const { m, failed } = useReplay(fixture.id, 'final', `${row.seed}:${JSON.stringify(row.ht_changes ?? {})}`);
  // a replay that doesn't match the stored result (never expected) shows the result only
  const usable = m && m.score[0] === row.home_score && m.score[1] === row.away_score ? m : null;
  if (!m && !failed) return <Loader label="Loading match" />;
  return <Playback key={usable ? 'sim' : 'none'} m={usable} row={row} clubs={clubs} fixture={fixture} startAtEnd={atEnd} watchers={watchers} onContinue={onContinue} />;
}

/** The match as it happens: same moment on every screen. */
function LiveMatch({ live, clubs, fixture, mySide, offset, watchers, act, busy, actionErr, talksOn, look }: {
  talksOn: boolean; look: Look | null; live: LiveRow; clubs: [Club, Club]; fixture: Fixture; mySide: 'home' | 'away' | null; offset: number; watchers: Watcher[];
  act: (a: string, extra?: Record<string, unknown>, quiet?: boolean) => Promise<boolean>; busy: boolean; actionErr: string | null;
}) {
  const second = live.phase === 'second_half';
  const changesKey = JSON.stringify([live.changes ?? [], second ? live.ht_changes ?? {} : {}]);
  // first half and half-time: the match with the changes made so far (it paces the half), with the
  // half-time state; second half: the match with every change. The server simulates both.
  const { m: sim } = useReplay(live.fixture_id, second ? 'final' : 'first', `${live.seed}:${second}:${changesKey}`);
  // A change during play only alters the match from the next stoppage, and the match is held
  // meanwhile: keep showing the current replay while the new one loads (a new half reloads).
  const [kept, setKept] = useState<{ phase: string; m: ReplayMatch } | null>(null);
  if (sim && (kept?.m !== sim || kept.phase !== live.phase)) setKept({ phase: live.phase, m: sim });
  const m = sim ?? (kept && kept.phase === live.phase ? kept.m : null);
  const frames = useMemo(() => m?.frames ?? [], [m]);
  const pacing = useMemo(() => (m ? buildPacing(m.events, frames, m.setPieces, m.firstHalfOnly) : null), [m, frames]);
  const htT = m?.events.find((e) => e.kind === 'halftime')?.t ?? 0;
  const replays = useMemo(() => (m ? goalReplays(m.events, frames, htT) : []), [m, frames, htT]);
  const timeline = useMemo(() => (pacing && frames.length ? makeTimeline(frames, pacing, replays) : null), [frames, pacing, replays]);
  const lastT = frames.length ? frames[frames.length - 1][0] : 0;
  const { vt, countdown, replay } = useLiveVt(m ? live : null, timeline, htT, lastT, offset);

  // the first screen to reach the whistle tells the server
  const told = useRef('');
  useEffect(() => {
    if (!m) return;
    const tag = `${live.phase}:${live.fixture_id}`;
    if (told.current === tag) return;
    if (live.phase === 'first_half' && vt >= htT && htT > 0) {
      told.current = tag;
      act('halftime', {}, true).then((ok) => { if (!ok) setTimeout(() => { told.current = ''; }, 4000); });
    }
    if (live.phase === 'second_half' && vt >= lastT && lastT > 0) {
      told.current = tag;
      act('finish', {}, true).then((ok) => { if (!ok) setTimeout(() => { told.current = ''; }, 4000); });
    }
  }, [m, vt, htT, lastT, live.phase, live.fixture_id, act]);

  // team management: the match holds for everyone while a manager has it open
  const [manageRaw, setManage] = useState<{ open: boolean; phase?: string; state: ManageState | null; busy: boolean; err: string | null }>({ open: false, state: null, busy: false, err: null });
  // a new half (or full time) closes it
  const manage = manageRaw.open && manageRaw.phase !== live.phase ? { ...manageRaw, open: false } : manageRaw;
  const manageable = !!mySide && (live.phase === 'first_half' || live.phase === 'second_half') && !!m && (second ? vt < lastT : vt < htT);
  const post = useCallback(async (action: string, extra: Record<string, unknown>) => {
    const res = await fetch(`/api/fixtures/${live.fixture_id}/live`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...extra }) });
    return { ok: res.ok, body: await res.json().catch(() => ({})) };
  }, [live.fixture_id]);
  const openManage = useCallback(async () => {
    setManage({ open: true, phase: live.phase, state: null, busy: true, err: null });
    requestAnimationFrame(() => document.getElementById('team-management')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    const { ok, body } = await post('manage', { vt });
    setManage((p) => (p.open ? { ...p, busy: false, state: ok ? { at: body.at, minute: body.minute, team: body.team } : null, err: ok ? null : body.error ?? 'Could not open team management' } : p));
  }, [post, vt, live.phase]);
  const closeManage = useCallback(() => {
    setManage({ open: false, state: null, busy: false, err: null });
    post('cancel', {});
  }, [post]);
  const confirmManage = useCallback(async (change: HalftimeChange) => {
    setManage((p) => ({ ...p, busy: true, err: null }));
    const { ok, body } = await post('change', { change, vt });
    if (ok) { setManage({ open: false, state: null, busy: false, err: null }); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    else setManage((p) => ({ ...p, busy: false, err: body.error ?? 'The change could not go in' }));
  }, [post, vt]);

  if (!m) return <Loader label="Loading match" />;
  const managingName = live.managing ? clubs[live.managing === 'home' ? 0 : 1].name : null;
  const row: MatchRow = {
    seed: Number(live.seed), engine_version: m.engine, home_sheet: live.home_sheet!, away_sheet: live.away_sheet!,
    home_score: 0, away_score: 0, home_pens: null, away_pens: null, stats: [{}, {}] as unknown as MatchRow['stats'], player_lines: [],
  };
  return (
    <Playback m={m} row={row} clubs={clubs} fixture={fixture} watchers={watchers}
      live={{
        vt, countdown, replay, speed: live.speed, halftime: live.phase === 'halftime',
        paused: live.paused && live.phase !== 'halftime',
        pausedBy: live.paused_by ? clubs[live.paused_by === 'home' ? 0 : 1].name : null,
        onSpeed: mySide ? (s) => act('speed', { speed: s, vt }, true) : undefined,
        onPlay: mySide ? () => act('play', {}, true) : undefined,
        onPause: mySide ? () => act('pause', { vt }, true) : undefined,
        onManage: manageable && !manage.open ? openManage : undefined,
        managing: live.paused ? (live.managing && live.managing === mySide ? 'you' : managingName) : null,
        panel: live.phase === 'halftime'
          ? <Halftime m={m} ht={m.ht} live={live} talksOn={talksOn} look={look} clubs={clubs} mySide={mySide} offset={offset} busy={busy} err={actionErr} onReady={(change) => act('ht_ready', { change })} />
          : manage.open && mySide
            ? <TeamManagement key={manage.state?.at ?? 'loading'} m={m} state={manage.state} clubs={clubs} mySide={mySide} busy={manage.busy} err={manage.err} onConfirm={confirmManage} onCancel={closeManage} />
            : null,
      }} />
  );
}

export interface LiveControl {
  vt: number; countdown: number | null; speed: Speed; halftime: boolean;
  /** The goal replay on screen (same moment on every screen): index into goalReplays, real seconds into it. */
  replay: { k: number; s: number } | null;
  /** Held by a manager, or waiting for one to press play at kick-off. */
  paused: boolean; pausedBy: string | null;
  /** Only the two managers get these. */
  onSpeed?: (s: Speed) => void;
  onPlay?: () => void;
  onPause?: () => void;
  /** Opens team management (managers, while the match is being played). */
  onManage?: () => void;
  /** Who has team management open while the match is held: 'you', a club name, or null. */
  managing?: string | null;
  panel: React.ReactNode;
}

export function Playback({ m, row, clubs, fixture, startAtEnd, watchers, live, onContinue }: {
  m: MatchView | null; row: MatchRow; clubs: [Club, Club]; fixture: Fixture; startAtEnd?: boolean; watchers: Watcher[]; live?: LiveControl; onContinue?: () => void;
}) {
  const [home, away] = clubs;
  const awayColour = hexDist(home.primary_color, away.primary_color) < 120 ? away.secondary_color : away.primary_color;
  const colours = [home.primary_color, awayColour];

  const frames = useMemo(() => m?.frames ?? [], [m]);
  const lastT = frames.length ? frames[frames.length - 1][0] : 0;
  const [ownVt, setVt] = useState(m && !startAtEnd ? 0 : lastT);
  const [playing, setPlaying] = useState(false);
  const [ownSpeed, setSpeed] = useState<Speed>('normal');
  const [tab, setTab] = useState<'stats' | 'lineups' | 'watching'>('stats');
  const [lineupTeam, setLineupTeam] = useState<0 | 1>(0);
  const vtRef = useRef(ownVt);
  const vt = live ? live.vt : ownVt;
  const speed = live ? live.speed : ownSpeed;

  // Commentary lines, written once in ledger order so the wording is stable.
  const lines = useMemo<Line[]>(() => {
    if (!m) return [];
    const rng = new Rng(Number(row.seed) + 7);
    const out: Line[] = [];
    // Fouls that lead to a set piece worth showing get a line even in midfield.
    const shownFouls = new Set(setPieceMoments(m.events, m.setPieces).map((sm) => sm.foul).filter(Boolean));
    const told = worthTelling(m.events);
    for (const e of m.events) {
      if (!told.has(e) && !shownFouls.has(e)) continue;
      const raw = describe(m, e, rng);
      if (!raw) continue;
      const [lead, tail] = raw.split('|||');
      const t = e.t ?? 0;
      out.push({ at: e.shot ? t - 1.2 : t, end: e.tEnd ?? t, lead: noEmoji(lead), tail: tail && noEmoji(tail), e, tag: rowTag(e), label: rowLabel(e, rowTag(e)) });
    }
    // The set-up of a penalty or a free kick near goal gets its own line, just before the kick.
    for (const sm of setPieceMoments(m.events, m.setPieces)) {
      const { sp } = sm;
      if (sp.kind === 'corner' || !sm.foul) continue;
      const crossing = sp.kind === 'freekick' && !sp.direct && sp.ax > 66;
      if (sp.kind === 'freekick' && !sp.direct && !crossing) continue;
      const tk = sp.taker ? m.byId.get(sp.taker)?.shortName ?? 'The taker' : 'The taker';
      const yards = Math.round(sp.dist * 1.094);
      const lead = sp.kind === 'penalty'
        ? rng.pick([`${tk} places the ball on the spot. Everyone else waits on the edge of the box.`, `${tk} steps up. Just the keeper to beat from twelve yards.`])
        : sp.direct
          ? rng.pick([`${tk} stands over it, ${yards} yards out. The wall is set.`, `${tk} lines up the free kick from ${yards} yards. The keeper organises his wall.`])
          : rng.pick([`${tk} gets ready to swing it in. Bodies lined up on the edge of the box.`, `${tk} to deliver. The defence holds a line, the runners wait for the cue.`]);
      const at = Math.max(sp.t0 + 0.5, sp.at - 2.5);
      out.push({ at, end: at, lead, e: { ...sm.foul, t: at, kind: 'foul' }, tag: 'setpiece', label: SP_LABEL[sp.kind] });
    }
    return out.sort((a, b) => a.at - b.at);
  }, [m, row.seed]);
  const moments = useMemo(() => (m ? setPieceMoments(m.events, m.setPieces) : []), [m]);

  // Cumulative open-play possession per frame.
  const poss = useMemo(() => {
    const c = new Float32Array(frames.length * 2);
    let a = 0, b = 0;
    frames.forEach((f, i) => {
      if (f[5] !== 3) { if (f[6] === 0) a++; else b++; }
      c[2 * i] = a; c[2 * i + 1] = b;
    });
    return c;
  }, [frames]);

  // Last frame at or before t.
  const frameIndex = useCallback((t: number) => {
    let lo = 0, hi = frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (frames[mid][0] <= t) lo = mid; else hi = mid - 1;
    }
    return lo;
  }, [frames]);

  // Fixed real length per speed (see pacing.ts); levels mark highlights.
  const pacing = useMemo(() => (m ? buildPacing(m.events, frames, m.setPieces, m.firstHalfOnly) : null), [m, frames]);
  const htT = useMemo(() => m?.events.find((e) => e.kind === 'halftime')?.t ?? null, [m]);
  const replays = useMemo(() => (m ? goalReplays(m.events, frames, htT) : []), [m, frames, htT]);
  const holdRef = useRef(0);
  // a goal replay playing on this screen (not live): which one, and real seconds into it
  const [ownReplay, setOwnReplay] = useState<{ k: number; s: number } | null>(null);
  const replayRef = useRef<{ k: number; s: number } | null>(null);
  const setReplay = useCallback((r: { k: number; s: number } | null) => { replayRef.current = r; setOwnReplay(r); }, []);

  useEffect(() => {
    if (!playing || !pacing) return;
    let raf = 0, last = performance.now();
    const step = (now: number) => {
      // Keep to the clock when the device draws slowly (old phones, a hidden or
      // throttled tab): a 0.1 s cap made a 1 fps screen play 10 times too slow.
      const dt = Math.min(0.5, (now - last) / 1000);
      last = now;
      const t = vtRef.current;
      const rp = replayRef.current;
      if (rp) {
        const s = rp.s + dt;
        setReplay(s >= replays[rp.k].hold ? null : { k: rp.k, s });
      } else if (holdRef.current > 0) {
        holdRef.current -= dt;
      } else {
        let next = Math.min(lastT, t + dt * pacing.rate(frameIndex(t), speed));
        if (htT != null && t < htT && next >= htT) { next = htT; holdRef.current = HALFTIME_HOLD; }
        const k = replays.findIndex((r) => t < r.at && next >= r.at);
        if (k >= 0) { next = replays[k].at; setReplay({ k, s: 0 }); }
        vtRef.current = next;
        setVt(next);
        if (next >= lastT) { setPlaying(false); return; }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, pacing, frameIndex, lastT, htT, replays, setReplay]);

  const done = vt >= lastT;
  const started = vt > 0 || (!!live && live.countdown == null && !live.paused);
  const kickoffWait = !!live && live.paused && vt === 0;
  function skip() { holdRef.current = 0; setReplay(null); vtRef.current = lastT; setVt(lastT); setPlaying(false); }
  function restart() { vtRef.current = 0; holdRef.current = 0; setReplay(null); setVt(0); setPlaying(true); }
  const replay = live ? live.replay : ownReplay;
  const rp = replay && replays[replay.k] ? replays[replay.k] : null;
  const rvt = rp ? replayClock(rp, replay!.s) : vt;

  // ----- what is on screen at vt -----
  const events = m?.events ?? [];
  const seen = (e: MatchEvent) => (e.tEnd ?? e.t ?? 0) <= vt;
  const goals = m ? events.filter((e) => e.kind === 'goal' && seen(e)) : [];
  const score = m ? [goals.filter((g) => g.team === 0).length, goals.filter((g) => g.team === 1).length] : [row.home_score, row.away_score];
  // Flash GOAL only when a goal goes in on this screen. Goals already scored when the
  // viewer mounts (page load, kick-off of the second half, reconnect) never replay it.
  const goalCount = goals.length;
  const prevGoals = useRef(goalCount);
  const [flash, setFlash] = useState<number | null>(null);
  useEffect(() => {
    if (goalCount > prevGoals.current) {
      setFlash(goalCount);
      const t = setTimeout(() => setFlash(null), 2000);
      prevGoals.current = goalCount;
      return () => clearTimeout(t);
    }
    prevGoals.current = goalCount;
  }, [goalCount]);
  const fi = frames.length ? frameIndex(vt) : 0;
  const stats = m
    ? ([0, 1] as const).map((t) => {
        const own = events.filter((e) => e.team === t && seen(e));
        const shots = own.filter((e) => e.shot);
        const total = (poss[2 * fi] + poss[2 * fi + 1]) || 1;
        return {
          possession: Math.round((100 * poss[2 * fi + t]) / total),
          shots: shots.length,
          onTarget: shots.filter((e) => e.shot!.onTarget).length,
          xg: Math.round(shots.reduce((s, e) => s + e.shot!.xg, 0) * 100) / 100,
          corners: own.filter((e) => e.kind === 'corner').length,
          fouls: own.filter((e) => e.kind === 'foul' || e.kind === 'penalty').length,
        };
      })
    : [row.stats[0], row.stats[1]];
  if (m && !started) { stats[0].possession = 50; stats[1].possession = 50; }

  const ht = events.find((e) => e.kind === 'halftime');
  const minute = frames.length ? frames[fi][7] : 90;
  const second = ht ? vt > (ht.t ?? 0) : false;
  const clockText = live?.countdown != null ? (vt > 0 ? `Back in ${live.countdown}` : `Kick-off in ${live.countdown}`) : live?.halftime ? 'Half-time' : live?.paused && vt > 0 ? 'Paused' : done ? 'Full-time' : !started ? 'Kick-off' : ht && vt >= (ht.t ?? 0) && vt < (ht.t ?? 0) + 1 ? 'Half-time'
    : !second && minute > 45 ? `45+${Math.max(1, Math.ceil(minute - 45))}'` : second && minute > 90 ? `90+${Math.max(1, Math.ceil(minute - 90))}'` : `${Math.max(1, Math.ceil(minute))}'`;
  const big = (playing || (!!live && !live.halftime && !live.paused && live.countdown == null && !done)) && !!pacing && pacing.levels[fi] >= 4;
  const feed = kickoffWait ? [] : lines.filter((l) => l.at <= vt).reverse();
  // a second yellow comes with its red: list the sending-off once
  const keyMoments = events.filter((e) => ['goal', 'yellow', 'red', 'sub', 'injury'].includes(e.kind) && !(e.kind === 'yellow' && e.importance >= 3) && seen(e)).reverse();
  const moment = started && !done ? moments.find((sm) => vt >= sm.from && vt <= sm.to) ?? null : null;
  const shown = done && row.home_pens != null;

  return (
    <>
      <section style={{ background: 'var(--ink)', color: 'var(--ground)', borderTop: '2px solid #3a3e40' }} aria-label="Score">
        <div className="page" style={{ padding: '14px 24px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px 1fr', alignItems: 'center', gap: 24 }}>
            <div className="row" style={{ justifyContent: 'flex-end', gap: 14, flexWrap: 'nowrap' }}>
              <span className="px" style={{ fontSize: 26, textAlign: 'right' }}>{home.name}</span>
              <Crest primary={home.primary_color} secondary={home.secondary_color} look={home.club_look} size={48} />
            </div>
            <div style={{ textAlign: 'center' }}>
              <div className="px" style={{ fontSize: 48, lineHeight: 1 }} aria-live="polite">{score[0]} – {score[1]}</div>
              <div className="px" style={{ fontSize: 22, color: done ? 'var(--gold)' : 'var(--red-l)', marginTop: 8 }}>{clockText}</div>
              {shown && <div className="mono" style={{ fontSize: 12, marginTop: 4 }}>{row.home_pens}–{row.away_pens} on penalties</div>}
            </div>
            <div className="row" style={{ gap: 14, flexWrap: 'nowrap' }}>
              <Crest primary={away.primary_color} secondary={away.secondary_color} look={away.club_look} size={48} />
              <span className="px" style={{ fontSize: 26 }}>{away.name}</span>
            </div>
          </div>
          {goals.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 160px 1fr', gap: 24, marginTop: 12, fontSize: 13 }}>
              {[0, 1].map((t) => (
                <div key={t} style={{ textAlign: t === 0 ? 'right' : 'left', gridColumn: t === 0 ? 1 : 3, color: 'var(--muted)' }}>
                  {goals.filter((g) => g.team === t).map((g, i) => (
                    <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginLeft: t === 0 ? 14 : 0, marginRight: t === 1 ? 14 : 0 }}>
                      <Icon name="ball" size={10} /> {m?.byId.get(g.players[0])?.shortName} {clock(g)}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="page match-page">
        <div className="match-stage">
          {m && live && (
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="row">
              {live.onPlay && !live.halftime && !done && (
                live.paused ? (
                  <button className="btn primary" onClick={live.onPlay}><Icon name="play" /> {kickoffWait ? 'Kick off' : 'Resume'}</button>
                ) : (
                  <button className="btn" onClick={live.onPause}><Icon name="pause" /> Pause</button>
                )
              )}
              {live.onManage && (
                <button className="btn dark" onClick={live.onManage} title="Subs, shape, roles and game plan. The match is held while you decide."><Icon name="shirt" /> Team management</button>
              )}
              <div className="seg" role="group" aria-label="Speed">
                {(['slow', 'normal', 'fast'] as const).map((s) => (
                  <button key={s} aria-pressed={speed === s} disabled={!live.onSpeed || live.halftime} onClick={() => live.onSpeed?.(s)} title={`About ${MATCH_MINUTES[s]} min for the whole match`}>{s[0].toUpperCase() + s.slice(1)} · {MATCH_MINUTES[s]}m</button>
                ))}
              </div>
              </div>
              <span className="muted" style={{ fontSize: 13 }}>{live.onSpeed ? 'Live: either manager can pause, change the speed or make changes' : 'Live: the managers control the match'}</span>
            </div>
          )}
          {m && !live && (
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <div className="row">
                {done ? (
                  <button className="btn dark" onClick={restart}><Icon name="play" /> Watch again</button>
                ) : (
                  <button className="btn primary" onClick={() => setPlaying(!playing)}>
                    <Icon name={playing ? 'pause' : 'play'} /> {playing ? 'Pause' : started ? 'Resume' : 'Kick off'}
                  </button>
                )}
                {rp && !live && <button className="btn" onClick={() => setReplay(null)}><Icon name="skip" /> Skip replay</button>}
                <div className="seg" role="group" aria-label="Speed">
                  {(['slow', 'normal', 'fast'] as const).map((s) => (
                    <button key={s} aria-pressed={speed === s} onClick={() => setSpeed(s)} title={`About ${MATCH_MINUTES[s]} min for the whole match`}>{s[0].toUpperCase() + s.slice(1)} · {MATCH_MINUTES[s]}m</button>
                  ))}
                </div>
              </div>
              {!done && <button className="btn" onClick={skip}><Icon name="skip" /> Skip to result</button>}
              {done && onContinue && <button className="btn primary" onClick={onContinue}>Continue <Icon name="arrow" /></button>}
            </div>
          )}
          {!m && done && onContinue && (
            <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn primary" onClick={onContinue}>Continue <Icon name="arrow" /></button></div>
          )}
          <div className="match-screen">
          <div className={rp ? 'pitch-box replaying' : 'pitch-box'}>
            {m ? <Pitch m={m} vt={rvt} fi={rp ? frameIndex(rvt) : fi} colours={colours} moment={rp ? null : moment} /> : (
              <div className="empty" style={{ margin: 16 }}>{home.name} {row.home_score} – {row.away_score} {away.name}</div>
            )}
            {rp && (
              <div className="replay-badge"><Icon name="play" size={12} /><span className="px">Replay</span></div>
            )}
            {moment && !rp && <SetPieceBanner m={m!} sm={moment} vt={vt} clubs={clubs} />}
            {big && !rp && (
              <div style={{ position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', background: 'var(--red)', color: 'var(--on-red)', border: '2px solid var(--ink)', borderRadius: 4, padding: '6px 14px', boxShadow: '3px 3px 0 var(--ink)' }}>
                <span className="px" style={{ fontSize: 18 }}>Big chance</span>
              </div>
            )}
            {(live?.countdown != null || live?.halftime) && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#22201C88' }}>
                <span className="px" style={{ fontSize: live.halftime ? 56 : 120, color: 'var(--gold)', textShadow: '5px 5px 0 var(--ink)' }}>{live.halftime ? 'Half-time' : live.countdown}</span>
                {live.halftime && <span style={{ position: 'absolute', bottom: 16, color: 'var(--ground)', fontWeight: 700 }}>Team talk below</span>}
              </div>
            )}
            {live?.paused && live.countdown == null && !live.halftime && (
              <div className="stack" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', gap: 14, background: '#22201CAA', textAlign: 'center', padding: 16 }}>
                <span className="px" style={{ fontSize: kickoffWait || live.managing ? 'clamp(26px, 6vw, 44px)' : 'clamp(32px, 8vw, 56px)', color: 'var(--gold)', textShadow: '4px 4px 0 var(--ink)' }}>{live.managing ? 'Team changes' : kickoffWait ? 'Ready for kick-off' : 'Paused'}</span>
                {live.managing === 'you' ? null : live.onPlay ? (
                  <button className="btn primary large" onClick={live.onPlay}><Icon name="play" /> {kickoffWait ? 'Kick off' : 'Resume'}</button>
                ) : null}
                <span style={{ color: 'var(--ground)', fontWeight: 700, fontSize: 14 }}>
                  {live.managing === 'you' ? 'The match is held for everyone while you make your changes below.'
                    : live.managing ? `${live.managing} is making changes. The match is held until they are done.`
                    : kickoffWait
                    ? live.onPlay ? 'Either manager can press play. It starts on every screen at once.' : 'Waiting for a manager to press play'
                    : `${live.pausedBy ?? 'A manager'} paused the match${live.onPlay ? '' : '. Waiting for a manager to resume.'}`}
                </span>
              </div>
            )}
            {flash != null && !done && !rp && (
              <div key={flash} className="goal-flash">
                <span className="px" style={{ fontSize: 96, color: 'var(--gold)', textShadow: '5px 5px 0 var(--ink)' }}>GOAL</span>
              </div>
            )}
          </div>
          {m && <Caption line={rp ? null : feed[0] ?? null} vt={vt} replay={rp} m={m} clubs={clubs} />}
          </div>
        </div>
        {live?.panel}

        <div className="match-below">
          <section className="panel match-feed" aria-label="Commentary">
            <div className="panel-head"><span className="lbl">Commentary</span><span className="lbl" style={{ color: 'var(--ink)' }}>{stageLabel(fixture)}</span></div>
            {feed.length ? (
              <ol className="feed">
                {feed.map((l, i) => {
                  const ended = l.end <= vt;
                  const goal = l.e.kind === 'goal' && ended;
                  return (
                    <li key={feed.length - i} className={goal ? 'goal' : KEY.includes(l.e.kind) ? 'key' : l.tag ?? (l.e.importance >= 2 ? 'big' : undefined)}>
                      <span className="m">{clock(l.e)}</span>
                      <span>
                        {l.label && !goal && <span className="feed-tag">{l.label}</span>}
                        {l.lead}{l.tail && ended ? ` ${l.tail}` : ''}
                      </span>
                    </li>
                  );
                })}
              </ol>
            ) : <div className="pad"><div className="empty">{m ? 'Waiting for kick-off' : 'Replay unavailable'}</div></div>}
          </section>
          <section className="panel match-side" aria-label="Match details">
            <div className="deck-tabs" role="tablist">
              {([['stats', 'Stats'], ['lineups', 'Line-ups'], ['watching', `Watching · ${watchers.length}`]] as const).map(([k, label]) => (
                <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{label}</button>
              ))}
            </div>
            {tab === 'stats' && (
              <div className="deck-body">
                <div className="row deck-teams">
                  <span className="row" style={{ gap: 8 }}><Crest primary={home.primary_color} secondary={home.secondary_color} look={home.club_look} size={16} /><span className="lbl" style={{ color: 'var(--ink)' }}>{home.short_code}</span></span>
                  <span className="row" style={{ gap: 8 }}><span className="lbl" style={{ color: 'var(--ink)' }}>{away.short_code}</span><Crest primary={away.primary_color} secondary={away.secondary_color} look={away.club_look} size={16} /></span>
                </div>
                <div className="pad stack" style={{ gap: 14 }}>
                  {([
                    ['Possession', 'possession', '%'], ['Shots', 'shots', ''], ['On target', 'onTarget', ''], ['xG', 'xg', ''], ['Corners', 'corners', ''], ['Fouls', 'fouls', ''],
                  ] as const).map(([label, k, unit]) => {
                    const a = Number(stats[0][k] ?? 0), b = Number(stats[1][k] ?? 0);
                    const share = a + b ? a / (a + b) : 0.5;
                    return (
                      <div key={k}>
                        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
                          <span className="px" style={{ fontSize: 17 }}>{k === 'xg' ? a.toFixed(2) : a}{unit}</span>
                          <span className="lbl">{label}</span>
                          <span className="px" style={{ fontSize: 17 }}>{k === 'xg' ? b.toFixed(2) : b}{unit}</span>
                        </div>
                        <div style={{ display: 'flex', height: 8, border: '2px solid var(--ink)', borderRadius: 2, overflow: 'hidden', marginTop: 4 }}>
                          <span style={{ width: `${share * 100}%`, background: colours[0] }} />
                          <span style={{ flex: 1, background: colours[1] }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="panel-head" style={{ padding: '8px 16px', borderTop: '2px solid var(--ink)' }}><span className="lbl">Key moments</span></div>
                {keyMoments.length ? keyMoments.map((e, i) => {
                  const c = clubs[e.team];
                  const who = (id?: string) => (id ? m?.byId.get(id)?.shortName ?? '' : '');
                  const red = e.kind === 'red' || (e.kind === 'yellow' && e.importance >= 3);
                  const [icon, colour, text] = e.kind === 'goal' ? ['ball', undefined, `${who(e.players[0])}${e.shot?.assist ? `, from ${who(e.shot.assist)}` : ''}`]
                    : e.kind === 'sub' ? ['swap', 'var(--pitch)', `${who(e.players[0])} on for ${who(e.subOut)}`]
                    : e.kind === 'injury' ? ['flag', 'var(--muted)', `${who(e.players[0])} injured`]
                    : ['flag', red ? 'var(--red)' : 'var(--gold)', `${who(e.players[0])} ${red ? 'sent off' : 'booked'}`];
                  return (
                    <div key={i} className={`moment${e.kind === 'goal' ? ' goal' : ''}`}>
                      <span className="m">{clock(e)}</span>
                      <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={16} />
                      <Icon name={icon as 'ball'} size={12} color={colour} />
                      <span>{text}</span>
                    </div>
                  );
                }) : <div className="pad"><div className="empty">No goals or cards yet</div></div>}
                {done && row.player_lines.some((l) => l.rating != null) && (
                  <>
                    <div className="panel-head" style={{ padding: '8px 16px', borderTop: '2px solid var(--ink)' }}><span className="lbl">Top ratings</span><Icon name="star" /></div>
                    {[...row.player_lines].filter((l) => l.rating != null).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, 6).map((l) => {
                      const c = l.team === 0 ? home : away;
                      return (
                        <div key={l.id} className="row" style={{ padding: '8px 16px', borderBottom: '2px solid var(--ground-2)', flexWrap: 'nowrap' }}>
                          <Crest primary={c.primary_color} secondary={c.secondary_color} look={c.club_look} size={16} />
                          <span style={{ flex: 1, fontWeight: 700, fontSize: 14 }}>{l.name}</span>
                          <span className="px" style={{ fontSize: 18, color: (l.rating ?? 0) >= 8 ? 'var(--pitch)' : 'var(--ink)' }}>{l.rating?.toFixed(1)}</span>
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            )}
            {tab === 'lineups' && m && (
              <div className="deck-body">
                <div className="row deck-teams">
                  <div className="seg" role="group" aria-label="Team">
                    {([0, 1] as const).map((t) => (
                      <button key={t} aria-pressed={lineupTeam === t} onClick={() => setLineupTeam(t)}>
                        <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><Crest primary={clubs[t].primary_color} secondary={clubs[t].secondary_color} look={clubs[t].club_look} size={16} />{clubs[t].short_code}</span>
                      </button>
                    ))}
                  </div>
                  <span className="lbl">{m.formationAt(lineupTeam, vt)} · Rating</span>
                </div>
                <Lineups m={m} vt={vt} clubs={clubs} team={lineupTeam} finalLines={done && !live ? row.player_lines : undefined} />
              </div>
            )}
            {tab === 'watching' && <div className="deck-body"><Watchers list={watchers} clubs={clubs} bare /></div>}
          </section>
        </div>
      </div>
    </>
  );
}

/** The newest commentary line, large under the pitch, so nobody has to look away from the play. */
function Caption({ line, vt, replay, m, clubs }: { line: Line | null; vt: number; replay: GoalReplay | null; m: MatchView; clubs: [Club, Club] }) {
  if (replay) {
    const g = replay.goal;
    const club = clubs[g.team];
    const scorer = m.byId.get(g.players[0])?.shortName ?? 'Goal';
    const assist = g.shot?.assist ? m.byId.get(g.shot.assist)?.shortName : null;
    return (
      <div className="caption replay" aria-live="polite">
        <span className="m">{clock(g)}</span>
        <Crest primary={club.primary_color} secondary={club.secondary_color} look={club.club_look} size={20} />
        <span><b>{scorer}</b> scores for {club.name}{assist ? `, set up by ${assist}` : ''}.</span>
      </div>
    );
  }
  if (!line) return <div className="caption" />;
  const ended = line.end <= vt;
  const goal = line.e.kind === 'goal' && ended;
  return (
    <div key={line.at} className={`caption ${goal ? 'goal' : line.tag ?? ''}`} aria-live="polite">
      <span className="m">{clock(line.e)}</span>
      <span>
        {line.label && !goal && <span className="feed-tag">{line.label}</span>}
        {line.lead}{line.tail && ended ? ` ${line.tail}` : ''}
      </span>
    </div>
  );
}

/** Shown over the pitch while a set piece is on: what it is, for whom, and any card that came with it. */
function SetPieceBanner({ m, sm, vt, clubs }: { m: MatchView; sm: SetPieceMoment; vt: number; clubs: [Club, Club] }) {
  const club = clubs[sm.sp.team];
  const booked = sm.card ? m.byId.get(sm.card.players[0])?.shortName : null;
  const red = sm.card && (sm.card.kind === 'red' || sm.card.importance >= 3);
  const taker = sm.sp.taker ? m.byId.get(sm.sp.taker)?.shortName : null;
  const kicked = vt >= sm.sp.at;
  return (
    <div className="sp-banner" key={sm.sp.t0}>
      <div className="sp-kind">
        <Crest primary={club.primary_color} secondary={club.secondary_color} look={club.club_look} size={18} />
        <span className="px">{SP_LABEL[sm.sp.kind]}</span>
        {sm.sp.kind === 'freekick' && sm.sp.direct && <span className="sp-dist">{Math.round(sm.sp.dist * 1.094)} yds</span>}
      </div>
      {booked && <div className={`sp-card ${red ? 'red' : 'yellow'}`}><i />{booked}{red ? ' sent off' : ' booked'}</div>}
      {taker && !kicked && <div className="sp-taker">{taker} to take</div>}
    </div>
  );
}

/** The goal whose net is still rippling at vt, if any (1.6 match seconds after it goes in). */
function lastGoalNet(m: MatchView, vt: number): { t: number; side: 1 | -1; y: number } | null {
  for (let i = m.flights.length - 1; i >= 0; i--) {
    const f = m.flights[i];
    if (f.t0 > vt) continue;
    const end = f.t0 + f.dur;
    if (vt - end > 1.6) return null;
    if (f.kind === 'shot' && f.outcome === 'goal' && vt >= end) return { t: end, side: f.x1 > 52.5 ? 1 : -1, y: f.y1 };
  }
  return null;
}

/** Where the ball is heading in the quarter second before it goes dead at frame b, or null if b is where it really goes. */
function deadBallEnd(m: MatchView, prev: ArrayLike<number>, a: ArrayLike<number>, b: ArrayLike<number>, vt: number): [number, number, number] | null {
  if (a[5] === 3 || b[5] !== 3 || Math.hypot(b[1] - a[1], b[2] - a[2]) < 3) return null;
  for (let i = m.flights.length - 1; i >= 0; i--) {
    const f = m.flights[i];
    if (f.t0 > vt) continue;
    if (f.kind === 'shot' && f.outcome === 'goal' && f.t0 + f.dur > a[0]) return [f.x1 > 52.5 ? 105.8 : -0.8, f.y1, 0];
    break;
  }
  if (prev[5] === 3) return [a[1], a[2], a[3]];
  return [a[1] * 2 - prev[1], a[2] * 2 - prev[2], Math.max(0, a[3] * 2 - prev[3])];
}

function Pitch({ m, vt, fi, colours, moment }: { m: MatchView; vt: number; fi: number; colours: string[]; moment?: SetPieceMoment | null }) {
  const F = m.frames;
  const a = F[fi], b = F[Math.min(F.length - 1, fi + 1)];
  const k = b[0] > a[0] ? Math.max(0, Math.min(1, (vt - a[0]) / (b[0] - a[0]))) : 0;
  const lerp = (i: number) => a[i] + (b[i] - a[i]) * k;
  // In the air the ball follows its flight's own curve, dip and pace (flight.ts).
  const fl = a[5] === 1 ? flightAt(m.flights, vt) : null;
  const fu = fl ? (vt - fl.t0) / fl.dur : 0;
  const fp = fl ? flightPos(fl, fu) : null;
  // Goals ripple the net for a moment after the ball goes in, and the ball stays in it
  // (the engine puts it straight back on the centre spot).
  const goalIn = m.flights.length ? lastGoalNet(m, vt) : null;
  const inNet = goalIn && !fp && a[5] === 3;
  // When the ball goes dead the engine puts it on the restart spot in the very next frame.
  // Drawing the way there sent every goal flying back to the centre circle instead of into
  // the net: the ball finishes its own path instead, and a goal ends in the net.
  const end = !fp && !inNet ? deadBallEnd(m, F[Math.max(0, fi - 1)], a, b, vt) : null;
  const to = (i: 1 | 2 | 3) => a[i] + (end![i - 1] - a[i]) * k;
  const bx = fp ? fp.x : inNet ? (goalIn.side === 1 ? 105.8 : -0.8) : end ? to(1) : lerp(1);
  const by = fp ? fp.y : inNet ? goalIn.y : end ? to(2) : lerp(2), bz = fp ? fp.z : inNet ? 0 : end ? to(3) : lerp(3);
  const trail = fl && hasTrail(fl) && fu > 0.05 ? [0.05, 0.1, 0.15].map((d) => flightPos(fl, fu - d)) : [];
  // The ball turns as it moves: a seam drawn at an angle that follows its path.
  const spin = ((bx * 47 + by * 31) % 360 + 360) % 360;
  const owner = a[5] === 0 ? a[4] : -1;
  const sp = moment?.sp;
  const takerIdx = sp?.taker ? m.roster.indexOf(sp.taker) : -1;
  const cardIdx = moment?.card ? m.roster.indexOf(moment.card.players[0]) : -1;
  const cardRed = !!moment?.card && (moment.card.kind === 'red' || moment.card.importance >= 3);
  const settingUp = !!sp && vt < sp.at;
  const stripes = Array.from({ length: 10 }, (_, i) => <rect key={i} x={i * 10.5} y={0} width={10.5} height={68} fill={i % 2 ? '#13563B' : '#1F7350'} />);
  return (
    <svg viewBox="-3 -3 111 74" style={{ display: 'block', width: '100%', background: '#13563B' }} role="img" aria-label="Pitch">
      {stripes}
      <g stroke="#FFF7E8" strokeOpacity=".6" strokeWidth=".3" fill="none">
        <rect x={0} y={0} width={105} height={68} />
        <line x1={52.5} y1={0} x2={52.5} y2={68} />
        <circle cx={52.5} cy={34} r={9.15} />
        <rect x={0} y={13.84} width={16.5} height={40.32} /><rect x={88.5} y={13.84} width={16.5} height={40.32} />
        <rect x={0} y={24.84} width={5.5} height={18.32} /><rect x={99.5} y={24.84} width={5.5} height={18.32} />
        <path d="M16.5 26.7a9.15 9.15 0 0 1 0 14.6M88.5 26.7a9.15 9.15 0 0 0 0 14.6" />
      </g>
      <rect x={-1.2} y={30.34} width={1.2} height={7.32} fill="#FFF7E8" /><rect x={105} y={30.34} width={1.2} height={7.32} fill="#FFF7E8" />
      {settingUp && sp!.kind !== 'corner' && (
        <circle cx={bx} cy={by} r={9.15} fill="none" stroke="#E9A426" strokeWidth={0.35} strokeDasharray="1 1" strokeOpacity={0.9} className="sp-ring" />
      )}
      {goalIn && (
        <g transform={`translate(${goalIn.side === 1 ? 105 : 0} 34)`} className="net-ripple" key={goalIn.t}>
          {[-3, -1.5, 0, 1.5, 3].map((y) => (
            <path key={y} d={`M0 ${y} Q ${goalIn.side * (2.2 - Math.abs(y) * 0.35)} ${y + (goalIn.y - 34) * 0.3} 0 ${y}`} stroke="#FFF7E8" strokeWidth={0.18} fill="none" opacity={0.85} />
          ))}
        </g>
      )}
      {/* the player on the ball is drawn last, so his name label sits on top */}
      {(owner >= 0 ? [...m.roster.keys()].filter((i) => i !== owner).concat(owner) : [...m.roster.keys()]).map((i) => {
        const id = m.roster[i];
        const x0 = a[FRAME_HEAD + 2 * i];
        if (Number.isNaN(x0)) return null;
        let x1 = b[FRAME_HEAD + 2 * i], y1 = b[FRAME_HEAD + 2 * i + 1];
        const y0 = a[FRAME_HEAD + 2 * i + 1];
        if (Number.isNaN(x1)) { x1 = x0; y1 = y0; }
        const x = x0 + (x1 - x0) * k, y = y0 + (y1 - y0) * k;
        const p = m.byId.get(id)!;
        const team = m.teamOf(id);
        const gk = p.roles[0] === 'GK';
        return (
          <g key={id} transform={`translate(${x.toFixed(2)} ${y.toFixed(2)})`}>
            {owner === i && <circle r={2.65} fill="none" stroke="#FFF7E8" strokeWidth={0.6} />}
            {takerIdx === i && settingUp && <circle r={2.9} fill="none" stroke="#E9A426" strokeWidth={0.6} strokeDasharray="1.2 0.8" className="sp-taker-ring" />}
            {cardIdx === i && <rect x={-0.9} y={-5.6} width={1.8} height={2.5} rx={0.2} fill={cardRed ? '#C42E24' : '#F2C230'} stroke="#22201C" strokeWidth={0.25} />}
            <circle r={1.8} fill={gk ? (team === 0 ? '#E9A426' : '#22201C') : colours[team]} stroke={owner === i ? '#FFF7E8' : '#22201C'} strokeWidth={owner === i ? 0.5 : 0.35} />
            <text y={0.62} textAnchor="middle" fontSize={1.7} fontWeight={700} fill={gk && team === 0 ? '#22201C' : '#FFF7E8'} style={{ fontFamily: 'var(--px)' }}>{p.number ?? ''}</text>
            {owner === i ? (
              <g>
                <rect x={-(p.shortName.length * 0.5 + 0.9)} y={2.85} width={p.shortName.length + 1.8} height={2.3} rx={0.3} fill="#22201C" stroke="#FFF7E8" strokeWidth={0.15} />
                <text y={4.5} textAnchor="middle" fontSize={1.6} fontWeight={700} fill="#FFF7E8" style={{ fontFamily: 'var(--ui)' }}>{p.shortName}</text>
              </g>
            ) : (
              <text y={3.9} textAnchor="middle" fontSize={1.4} fill="#FFF7E8" opacity={0.85} style={{ fontFamily: 'var(--ui)' }}>{p.shortName}</text>
            )}
          </g>
        );
      })}
      {trail.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y - p.z * 0.45} r={0.75 - i * 0.15} fill="#FFF7E8" opacity={0.45 - i * 0.13} />
      ))}
      <g transform={`translate(${bx.toFixed(2)} ${by.toFixed(2)})`}>
        <ellipse rx={1.1 - Math.min(0.5, bz * 0.05)} ry={0.5 - Math.min(0.2, bz * 0.02)} cy={1} fill="#0005" opacity={Math.max(0.2, 1 - bz * 0.08)} />
        <g transform={`translate(0 ${(-bz * 0.45).toFixed(2)}) rotate(${spin.toFixed(0)})`}>
          <circle r={0.95 + bz * 0.04} fill="#FFF7E8" stroke="#22201C" strokeWidth={0.25} />
          <path d={`M${-0.55 - bz * 0.02} 0 Q 0 0.45 ${0.55 + bz * 0.02} 0`} stroke="#22201C" strokeWidth={0.16} fill="none" opacity={0.7} />
        </g>
      </g>
    </svg>
  );
}
