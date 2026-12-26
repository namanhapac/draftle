'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { type MatchView, type ReplayMatch } from '@/lib/engine/match-view';
import { clock, Narrator, worthTelling } from '@/lib/engine/commentary';
import { Rng } from '@/lib/engine/rng';
import { holdsUpOthers, INJURY_GRACE, LIVE_COLUMNS, movesOnAt, openInjury, type HalftimeChanges, type LiveRow } from '@/lib/live-shared';
import { buildPacing, HALFTIME_HOLD, isBigChance, isPenaltyView, matchCuts, MATCH_MINUTES, quietSpells, replayClock, setPieceMoments, type GoalReplay, type SetPieceMoment, type Speed } from '@/lib/engine/pacing';
import { makeTimeline } from '@/lib/engine/timeline';
import { asLook, shortName, type Look } from '@/lib/kit';
import { hexDist, Pitch } from './Pitch';
import { PenaltyCut } from './PenaltyCut';
import { Result } from './Result';
import { MyMatch } from '../../MyMatch';
import { useWatchers, type Watcher } from '../../watchers';
import { LeaveDialog } from '../../Sheets';
import { useStayOnBack } from '../../staying';
import { useHere } from '@/components/here';
import { Halftime, InjurySub, Lineups, Pregame, TeamManagement, TopRatings, useInjuryClock, useLiveVt, useReplay, Watchers, type ManageState } from './live';
import { useServerOffset } from '../../useServerOffset';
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
interface Line { at: number; lead: string; tail?: string; e: MatchEvent; tag?: RowTag; label?: string }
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

/** A match handed in up front (the staff screen viewer): nothing loads, nothing is sent. */
export interface DemoMatch { fixture: Fixture; clubs: [Club, Club]; row: MatchRow | null; live: LiveRow | null; watchers: Watcher[] }

export function Viewer({ gameId, fixtureId, userId, demo }: { gameId: string; fixtureId: string; userId: string; demo?: DemoMatch }) {
  const supabase = useMemo(() => createClient(), []);
  const router = useRouter();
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
  /** Another manager in the game waits for this match, so it can't stand still for ever. */
  const [awaited, setAwaited] = useState(false);
  // ?end=1: straight to the result (the season has just ended)
  const atResult = useSearchParams().get('end') === '1';
  const [showResult, setShowResult] = useState(atResult);
  const [rewound, setRewound] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [game, setGame] = useState<{ name: string; mode: string; status: string } | null>(null);
  const offset = useServerOffset();

  const load = useCallback(async () => {
    const { data: f } = await supabase.from('fixtures').select(FIXTURE_COLUMNS).eq('id', fixtureId).maybeSingle();
    if (!f) return setErr('Match not found, or you are not in this game.');
    setFixture(f as Fixture);
    const [{ data: cs }, { data: lv }, { data: g }, { data: all }] = await Promise.all([
      supabase.from('clubs').select(CLUB_COLUMNS).in('id', [f.home_club_id, f.away_club_id]),
      supabase.from('live_matches').select(LIVE_COLUMNS).eq('fixture_id', fixtureId).maybeSingle(),
      supabase.from('games').select('team_talks, name, mode, status').eq('id', gameId).maybeSingle(),
      supabase.from('clubs').select('id, owner_id, is_bot').eq('game_id', gameId),
    ]);
    // a clock in another of my games is on hold until this match is over: it can't stand still either
    const own = (cs ?? []).some((c) => c.owner_id === userId);
    const { data: held } = own ? await supabase.from('live_matches').select('fixture_id').not('held_left', 'is', null).neq('game_id', gameId).limit(1) : { data: null };
    setAwaited(holdsUpOthers(all ?? [], f) || !!held?.length);
    if (g) setGame(g);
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
  }, [supabase, fixtureId, gameId, userId]);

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

  // My match, from the kick-off to the result: every way out asks first, and it plays on without me.
  const phase = live?.phase;
  const inPlay = phase === 'first_half' || phase === 'halftime' || phase === 'second_half';
  const mineOn = inPlay && !!mySide;
  useHere(null, mineOn || !loaded);
  useStayOnBack(isDemo || !loaded ? null : mineOn, () => setLeaving(true));
  useEffect(() => {
    if (!mineOn || isDemo) return;
    const here = () => { supabase.rpc('seen_match', { p_fixture_id: fixtureId }).then(() => {}); };
    here();
    const t = setInterval(here, 20_000);
    return () => clearInterval(t);
  }, [supabase, fixtureId, mineOn, isDemo]);
  const goHome = () => {
    if (isDemo || !live || !mySide) return;
    supabase.rpc('seen_match', { p_fixture_id: fixtureId, p_here: false }).then(() => {});
    if (phase === 'halftime') act('ht_ready', { change: { assistant: true } }, true);
    else if (live.managing === mySide) act('cancel', {}, true);
    else if (live.paused && live.paused_by === mySide && !live.injury) act('play', {}, true);
  };

  const over = !!game && (game.status === 'finished' || game.mode === 'quick');
  const backMark = <><Icon name="back" size={12} /> <Logo size={15} /></>;
  const back = mineOn
    ? <button type="button" className="bar-home" aria-label="Leave the match" onClick={() => setLeaving(true)}>{backMark}</button>
    : <Link href={over ? '/games' : `/games/${gameId}`} className="bar-home" aria-label={over ? 'Home' : 'Back to the game'}>{backMark}</Link>;
  const stage = game?.mode === 'quick' ? 'Quick game' : fixture ? stageLabel(fixture) : 'Match';
  const myMatch = !isDemo && <MyMatch gameId={gameId} fixtureId={fixtureId} userId={userId} />;
  const appbar = (
    <>
    <header className="appbar">
      {back}
      <span style={{ fontWeight: 700 }}>{showResult && game ? game.name : stage}</span>
      {live && ['first_half', 'halftime', 'second_half'].includes(live.phase) && <span className="tag" style={{ marginLeft: 'auto', background: 'var(--red)' }}>Live</span>}
    </header>
    {myMatch}
    </>
  );
  // While a match is on screen the score takes the top bar's place.
  const top: TopBar = { plain: appbar, back, stage, under: myMatch };

  // Before kick-off, a manager's place is the Kick-off tab: ready, lineup and waiting are all there.
  const early = !isDemo && !!mySide && fixture?.status === 'scheduled' && (!live || live.phase === 'pregame');
  useEffect(() => { if (loaded && early) router.replace(`/games/${gameId}`); }, [loaded, early, router, gameId]);

  if (err && !fixture) return <>{appbar}<div className="narrow"><div className="empty">{err}</div></div></>;
  if (!loaded || !fixture || !clubs || early) return <>{appbar}<Loader /></>;

  if (inPlay && live?.seed != null) {
    return <>
      <LiveMatch top={top} live={live} clubs={clubs} mySide={mySide} offset={offset} watchers={watchers} act={act} busy={busy} actionErr={actionErr} talksOn={talksOn} look={myLook} awaited={awaited} />
      {leaving && mineOn && <LeaveDialog stage="match" onStay={() => setLeaving(false)} onHome={goHome} />}
    </>;
  }

  if (fixture.status !== 'played') {
    return (
      <>
        {appbar}
        <div className="page" style={{ maxWidth: 980 }}>
          <div style={{ textAlign: 'center', marginBottom: 24 }}><span className="lbl">{stage}</span></div>
          <div className="grid-main" style={{ gridTemplateColumns: 'minmax(0, 1fr) 280px' }}>
            <Pregame clubs={clubs} live={live} />
            <Watchers list={watchers} clubs={clubs} />
          </div>
        </div>
      </>
    );
  }

  if (!row) return <>{appbar}<Loader label="Loading match" /></>;
  if (showResult) return <>{appbar}<Result gameId={gameId} fixture={fixture} pair={clubs} userId={userId} onBack={() => { setRewound(true); setShowResult(false); }} /></>;
  return <Replay top={top} row={row} clubs={clubs} fixture={fixture} atEnd={phase === 'done' && !rewound} watchers={watchers} onContinue={isDemo ? undefined : () => { setShowResult(true); window.scrollTo(0, 0); }} />;
}

/** The top bar: `plain` while a match loads; with a match on screen, its parts sit around the score. */
interface TopBar { plain: React.ReactNode; back: React.ReactNode; stage: string; under: React.ReactNode }

/** A played match, from its stored replay. */
function Replay({ top, row, clubs, fixture, atEnd, watchers, onContinue }: { top: TopBar; row: MatchRow; clubs: [Club, Club]; fixture: Fixture; atEnd: boolean; watchers: Watcher[]; onContinue?: () => void }) {
  const { m, failed } = useReplay(fixture.id, 'final', `${row.seed}:${JSON.stringify(row.ht_changes ?? {})}`);
  // a replay that doesn't match the stored result (never expected) shows the result only
  const usable = m && m.score[0] === row.home_score && m.score[1] === row.away_score ? m : null;
  if (!m && !failed) return <>{top.plain}<Loader label="Loading match" /></>;
  return <Playback key={usable ? 'sim' : 'none'} top={top} m={usable} row={row} clubs={clubs} startAtEnd={atEnd} watchers={watchers} onContinue={onContinue} />;
}

/** The match as it happens: same moment on every screen. */
function LiveMatch({ top, live, clubs, mySide, offset, watchers, act, busy, actionErr, talksOn, look, awaited }: {
  top: TopBar; awaited: boolean; talksOn: boolean; look: Look | null; live: LiveRow; clubs: [Club, Club]; mySide: 'home' | 'away' | null; offset: number; watchers: Watcher[];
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
  const cuts = useMemo(() => (m ? matchCuts(m, htT) : []), [m, htT]);
  const timeline = useMemo(() => (pacing && frames.length ? makeTimeline(frames, pacing, cuts) : null), [frames, pacing, cuts]);
  const lastT = frames.length ? frames[frames.length - 1][0] : 0;
  // a hurt player whose manager has to choose who comes on: the clock stops there
  const down = useMemo(() => (m ? openInjury(m.events, live.anchor_vt) : null), [m, live.anchor_vt]);
  const downAt = down?.t ?? Infinity;
  const { vt, countdown, replay } = useLiveVt(m ? live : null, timeline, htT, lastT, offset, downAt);

  // the first screen to reach the whistle tells the server, and asks again if that didn't get through
  const told = useRef('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!m) return;
    const tag = `${live.phase}:${live.fixture_id}`;
    if (told.current === tag) return;
    if (live.phase === 'first_half' && vt >= htT && htT > 0) {
      told.current = tag;
      act('halftime', {}, true).then((ok) => { if (!ok) setTimeout(() => { told.current = ''; setRetry((n) => n + 1); }, 4000); });
    }
    if (live.phase === 'second_half' && vt >= lastT && lastT > 0) {
      told.current = tag;
      act('finish', {}, true).then((ok) => { if (!ok) setTimeout(() => { told.current = ''; setRetry((n) => n + 1); }, 4000); });
    }
  }, [m, vt, htT, lastT, live.phase, live.fixture_id, act, retry]);

  // Injuries: the first screen to get there has the server hold the match, and any screen tells it when the time is up.
  const injury = live.injury;
  const injuryLeft = useInjuryClock(injury, offset);
  const atInjury = !!m && !injury && (live.phase === 'first_half' || live.phase === 'second_half') && vt >= downAt;
  useEffect(() => {
    if (!atInjury) return;
    const tell = () => { act('injury', { vt: downAt }, true); };
    tell();
    const t = setInterval(tell, 4000);
    return () => clearInterval(t);
  }, [atInjury, downAt, act]);
  const until = injury?.until;
  useEffect(() => {
    if (!until) return;
    let t: ReturnType<typeof setTimeout>;
    const over = () => { act('injury_over', {}, true); t = setTimeout(over, 3000); };
    t = setTimeout(over, Math.max(0, Date.parse(until) - Date.now() - offset) + INJURY_GRACE * 1000 + 200);
    return () => clearTimeout(t);
  }, [until, offset, act]);
  const [picked, setPicked] = useState<{ at: number; err: string | null } | null>(null);
  const pickedNow = picked && picked.at === injury?.t ? picked : null;

  // team management: the match holds for everyone while a manager has it open
  const [manageRaw, setManage] = useState<{ open: boolean; phase?: string; state: ManageState | null; busy: boolean; err: string | null }>({ open: false, state: null, busy: false, err: null });
  // a new half (or full time) closes it
  const manage = manageRaw.open && manageRaw.phase !== live.phase ? { ...manageRaw, open: false } : manageRaw;
  const manageable = !!mySide && !live.injury && (live.phase === 'first_half' || live.phase === 'second_half') && !!m && (second ? vt < lastT : vt < htT);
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

  const replaceHurt = async (on: string | null) => {
    if (!injury) return;
    setPicked({ at: injury.t, err: null });
    const { ok, body } = await post('injury_sub', { on });
    if (!ok) setPicked({ at: injury.t, err: body.error ?? 'The substitution could not be made' });
  };

  if (!m) return <>{top.plain}<Loader label="Loading match" /></>;
  const managingName = live.managing ? clubs[live.managing === 'home' ? 0 : 1].name : null;
  const row: MatchRow = {
    seed: Number(live.seed), engine_version: m.engine, home_sheet: live.home_sheet!, away_sheet: live.away_sheet!,
    home_score: 0, away_score: 0, home_pens: null, away_pens: null, stats: [{}, {}] as unknown as MatchRow['stats'], player_lines: [],
  };
  const choosing = !!injury && injury.side === mySide && !injury.on && (!pickedNow || !!pickedNow.err);
  return (
    <>
    {choosing && <InjurySub m={m} injury={injury} left={injuryLeft} onPick={replaceHurt} err={pickedNow?.err ?? null} />}
    <Playback top={top} m={m} row={row} clubs={clubs} watchers={watchers}
      live={{
        injury: injury ? { name: m.byId.get(injury.id)?.shortName ?? 'A player', on: injury.on ? m.byId.get(injury.on)?.shortName ?? null : null, club: clubs[injury.side === 'home' ? 0 : 1].name, left: injuryLeft } : null,
        vt, countdown, replay, speed: live.speed, halftime: live.phase === 'halftime',
        paused: live.paused && live.phase !== 'halftime',
        playsOnAt: awaited && live.paused && !live.injury ? (movesOnAt(live) ?? 0) - offset : null,
        pausedBy: live.paused_by ? clubs[live.paused_by === 'home' ? 0 : 1].name : null,
        onSpeed: mySide ? (s) => act('speed', { speed: s, vt }, true) : undefined,
        onPlay: mySide && !live.injury ? () => act('play', {}, true) : undefined,
        onPause: mySide ? () => act('pause', { vt }, true) : undefined,
        onManage: manageable && !manage.open ? openManage : undefined,
        managing: live.paused ? (live.managing && live.managing === mySide ? 'you' : managingName) : null,
        panel: live.phase === 'halftime'
          ? <Halftime awaited={awaited} m={m} ht={m.ht} live={live} talksOn={talksOn} look={look} clubs={clubs} mySide={mySide} offset={offset} busy={busy} err={actionErr} onReady={(change) => act('ht_ready', { change })} onChoosing={(change) => void act('ht_prepare', { change }, true)} />
          : manage.open && mySide
            ? <TeamManagement key={manage.state?.at ?? 'loading'} m={m} state={manage.state} clubs={clubs} mySide={mySide} busy={manage.busy} err={manage.err} onConfirm={confirmManage} onCancel={closeManage} />
            : null,
      }} />
    </>
  );
}

export interface LiveControl {
  vt: number; countdown: number | null; speed: Speed; halftime: boolean;
  /** The goal replay or penalty on screen (same moment on every screen): index into matchCuts, real seconds into it. */
  replay: { k: number; s: number } | null;
  /** Held by a manager. */
  paused: boolean; pausedBy: string | null;
  /** While paused with others waiting for the match: when it plays on by itself (this device's clock, ms). */
  playsOnAt?: number | null;
  /** Only the two managers get these. */
  onSpeed?: (s: Speed) => void;
  onPlay?: () => void;
  onPause?: () => void;
  /** Opens team management (managers, while the match is being played). */
  onManage?: () => void;
  /** Who has team management open while the match is held: 'you', a club name, or null. */
  managing?: string | null;
  /** The match is held while a club replaces a hurt player: who, for whom, who is coming on, and the seconds left. */
  injury?: { name: string; on: string | null; club: string; left: number } | null;
  panel: React.ReactNode;
}

export function Playback({ top, m, row, clubs, startAtEnd, watchers, live, onContinue }: {
  top: TopBar;
  m: MatchView | null; row: MatchRow; clubs: [Club, Club]; startAtEnd?: boolean; watchers: Watcher[]; live?: LiveControl; onContinue?: () => void;
}) {
  const [home, away] = clubs;
  const awayColour = hexDist(home.primary_color, away.primary_color) < 120 ? away.secondary_color : away.primary_color;
  const colours = [home.primary_color, awayColour];

  const frames = useMemo(() => m?.frames ?? [], [m]);
  const lastT = frames.length ? frames[frames.length - 1][0] : 0;
  const [ownVt, setVt] = useState(m && !startAtEnd ? 0 : lastT);
  const [playing, setPlaying] = useState(false);
  const [ownSpeed, setSpeed] = useState<Speed>('normal');
  const [tab, setTab] = useState<'commentary' | 'stats' | 'lineups' | 'watching'>('commentary');
  const [lineupTeam, setLineupTeam] = useState<0 | 1>(0);
  const vtRef = useRef(ownVt);
  const clockVt = live ? live.vt : ownVt;
  const speed = live ? live.speed : ownSpeed;

  // Commentary lines, written once in ledger order so the wording is stable.
  const lines = useMemo<Line[]>(() => {
    if (!m) return [];
    const narrator = new Narrator(m, new Rng(Number(row.seed) + 7));
    const out: Line[] = [];
    // Fouls that lead to a set piece worth showing get a line even in midfield.
    const shownFouls = new Set(setPieceMoments(m.events, m.setPieces).map((sm) => sm.foul).filter(Boolean));
    const told = worthTelling(m.events);
    for (const e of m.events) {
      if (!told.has(e) && !shownFouls.has(e)) continue;
      const raw = narrator.line(e);
      if (!raw) continue;
      const [lead, tail] = raw.split('|||');
      const t = e.t ?? 0;
      out.push({ at: e.shot ? t - 1.2 : t, lead: noEmoji(lead), tail: tail && noEmoji(tail), e, tag: rowTag(e), label: rowLabel(e, rowTag(e)) });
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
        ? narrator.pick('set-pen', [`${tk} places the ball on the spot. Everyone else waits on the edge of the box.`, `${tk} takes the ball. Just the keeper to beat from twelve yards.`])
        : sp.direct
          ? narrator.pick('set-shot', [`${tk} stands over it, ${yards} yards out. The wall is set.`, `${tk} lines up the free kick from ${yards} yards. The keeper organises his wall.`, `${yards} yards out, and ${tk} fancies this.`])
          : narrator.pick('set-cross', [`${tk} gets ready to swing it in. Bodies lined up on the edge of the box.`, `${tk} to deliver. The defence holds a line, the runners wait for the cue.`, `${tk} has his hand up. This is going into the box.`, `Everyone is forward for this one. ${tk} over the ball.`]);
      const at = Math.max(sp.t0 + 0.5, sp.at - 2.5);
      out.push({ at, lead, e: { ...sm.foul, t: at, tEnd: at, kind: 'foul' }, tag: 'setpiece', label: SP_LABEL[sp.kind] });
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
  const quiet = useMemo(() => (m && pacing ? quietSpells(frames, pacing, setPieceMoments(m.events, m.setPieces), speed) : []), [m, frames, pacing, speed]);
  const htT = useMemo(() => m?.events.find((e) => e.kind === 'halftime')?.t ?? null, [m]);
  const cuts = useMemo(() => (m ? matchCuts(m, htT) : []), [m, htT]);
  const holdRef = useRef(0);
  // a goal replay or penalty playing on this screen (not live): which one, and real seconds into it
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
        const cut = cuts[rp.k];
        if (s < cut.hold) setReplay({ k: rp.k, s });
        else {
          setReplay(null);
          if (isPenaltyView(cut)) { vtRef.current = cut.back; setVt(cut.back); }
        }
      } else if (holdRef.current > 0) {
        holdRef.current -= dt;
      } else {
        let next = Math.min(lastT, t + dt * pacing.rate(frameIndex(t), speed));
        if (htT != null && t < htT && next >= htT) { next = htT; holdRef.current = HALFTIME_HOLD; }
        const k = cuts.findIndex((r) => t < r.at && next >= r.at);
        if (k >= 0) { next = cuts[k].at; setReplay({ k, s: 0 }); }
        vtRef.current = next;
        setVt(next);
        if (next >= lastT) { setPlaying(false); return; }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, pacing, frameIndex, lastT, htT, cuts, setReplay]);

  const replay = live ? live.replay : ownReplay;
  const cut = replay ? cuts[replay.k] ?? null : null;
  const pen = isPenaltyView(cut) ? cut : null;
  const rp = cut && !isPenaltyView(cut) ? cut : null;
  // In the goal view the clock holds before the kick: the score, the commentary and the
  // stats move on when the ball gets there, not when the view is over.
  const vt = pen && replay!.s >= pen.hit ? pen.back : clockVt;
  const done = vt >= lastT;
  const started = vt > 0 || (!!live && live.countdown == null && !live.paused);
  const kickingOff = !!live && live.countdown != null && vt < 1;
  function skip() { holdRef.current = 0; setReplay(null); vtRef.current = lastT; setVt(lastT); setPlaying(false); }
  function restart() { vtRef.current = 0; holdRef.current = 0; setReplay(null); setVt(0); setPlaying(true); }
  function skipCut() { if (pen) { vtRef.current = pen.back; setVt(pen.back); } setReplay(null); }
  const rvt = rp ? replayClock(rp, replay!.s) : vt;

  // ----- what is on screen at vt -----
  const events = m?.events ?? [];
  // A saved penalty stays open in the ledger until somebody else plays the ball; here it is over with the save.
  const penEnd = new Map(cuts.filter(isPenaltyView).map((c) => [c.pen, c.back]));
  const endOf = (e: MatchEvent) => penEnd.get(e) ?? e.tEnd ?? e.t ?? 0;
  const seen = (e: MatchEvent) => endOf(e) <= vt;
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
  const clockText = live?.countdown != null ? (vt >= 1 ? `Back in ${live.countdown}` : 'Kick-off') : live?.halftime ? 'Half-time' : live?.injury ? 'Injury' : live?.paused ? 'Paused' : done ? 'Full-time' : !started ? 'Kick-off' : ht && vt >= (ht.t ?? 0) && vt < (ht.t ?? 0) + 1 ? 'Half-time'
    : !second && minute > 45 ? `45+${Math.max(1, Math.ceil(minute - 45))}'` : second && minute > 90 ? `90+${Math.max(1, Math.ceil(minute - 90))}'` : `${Math.max(1, Math.ceil(minute))}'`;
  const running = playing || (!!live && !live.halftime && !live.paused && !live.injury && live.countdown == null && !done);
  const big = running && !!pacing && pacing.levels[fi] >= 4;
  const spell = running && started && !cut && flash == null ? quiet.find((q) => vt >= q.from && vt <= q.to) ?? null : null;
  const feed = kickingOff ? [] : lines.filter((l) => l.at <= vt).reverse();
  // a second yellow comes with its red: list the sending-off once
  const keyMoments = events.filter((e) => ['goal', 'yellow', 'red', 'sub', 'injury'].includes(e.kind) && !(e.kind === 'yellow' && e.importance >= 3) && seen(e)).reverse();
  // A penalty is over as a set piece once the goal view has shown it.
  const shownPens = [...penEnd.values()].filter((t) => t <= vt);
  const moment = started && !done ? moments.find((sm) => vt >= sm.from && vt <= sm.to && !(sm.sp.kind === 'penalty' && shownPens.some((t) => t >= sm.sp.at))) ?? null : null;
  const shown = done && row.home_pens != null;

  return (
    <>
      <header className="match-top">
        <div>{top.back}</div>
        <div className="match-score" aria-label="Score">
          <div className="side home">
            <div><div className="px name">{home.name}</div><Scorers goals={goals} team={0} m={m} /></div>
            <Crest primary={home.primary_color} secondary={home.secondary_color} look={home.club_look} size={38} />
          </div>
          <div className="mid">
            <div className="px score" aria-live="polite">{score[0]} – {score[1]}</div>
            <div className="px time" data-done={done}>{clockText}{shown ? ` · ${row.home_pens}–${row.away_pens} pens` : ''}</div>
          </div>
          <div className="side">
            <Crest primary={away.primary_color} secondary={away.secondary_color} look={away.club_look} size={38} />
            <div><div className="px name">{away.name}</div><Scorers goals={goals} team={1} m={m} /></div>
          </div>
        </div>
        <div className="end"><span className="lbl">{top.stage}</span>{live && <span className="tag">Live</span>}</div>
      </header>
      {top.under}

      <div className="page match-page">
        <div className="match-row">
        <div className="match-stage">
          <div className="match-screen">
          <div className={rp ? 'pitch-box replaying' : 'pitch-box'}>
            {m ? <Pitch m={m} vt={rvt} fi={rp ? frameIndex(rvt) : fi} colours={colours} moment={rp ? null : moment} /> : (
              <div className="empty" style={{ margin: 16 }}>{home.name} {row.home_score} – {row.away_score} {away.name}</div>
            )}
            {rp && (
              <div className="replay-badge"><Icon name="play" size={12} /><span className="px">Replay</span></div>
            )}
            <Waiting clock={clockText} spell={spell} vt={vt} />
            {penEnd.size > 0 && <PenaltyCut view={pen} s={replay?.s ?? 0} home={[colours[0], home.secondary_color]} away={[colours[1], awayColour === away.primary_color ? away.secondary_color : away.primary_color]} />}
            {moment && !cut && <SetPieceBanner m={m!} sm={moment} vt={vt} clubs={clubs} />}
            {big && !cut && (
              <div style={{ position: 'absolute', top: 12, left: '50%', transform: 'translateX(-50%)', background: 'var(--red)', color: 'var(--on-red)', border: '2px solid var(--ink)', borderRadius: 4, padding: '6px 14px', boxShadow: '3px 3px 0 var(--ink)' }}>
                <span className="px" style={{ fontSize: 18 }}>Big chance</span>
              </div>
            )}
            {(live?.countdown != null || live?.halftime) && (
              <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#22201C88' }}>
                <span className="px" style={{ fontSize: live.halftime ? 56 : kickingOff ? 80 : 120, color: 'var(--gold)', textShadow: '5px 5px 0 var(--ink)' }}>{live.halftime ? 'Half-time' : kickingOff ? 'Kick-off' : live.countdown}</span>
                {live.halftime && <span style={{ position: 'absolute', bottom: 16, color: 'var(--ground)', fontWeight: 700 }}>Team talk below</span>}
              </div>
            )}
            {live?.injury && (
              <div className="stack" role="status" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', gap: 14, background: '#22201CAA', textAlign: 'center', padding: 16 }}>
                <span className="px" style={{ fontSize: 'clamp(26px, 6vw, 44px)', color: 'var(--gold)', textShadow: '4px 4px 0 var(--ink)' }}>{live.injury.name} is injured</span>
                <span style={{ color: 'var(--ground)', fontWeight: 700, fontSize: 14 }}>
                  {live.injury.on ? `${live.injury.on} is coming on.` : <><span className="mono" style={{ color: 'var(--gold)' }}>{live.injury.left}</span> seconds for {live.injury.club} to choose who comes on.</>}
                </span>
              </div>
            )}
            {live?.paused && !live.injury && live.countdown == null && !live.halftime && (
              <div className="stack" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', gap: 14, background: '#22201CAA', textAlign: 'center', padding: 16 }}>
                <span className="px" style={{ fontSize: live.managing ? 'clamp(26px, 6vw, 44px)' : 'clamp(32px, 8vw, 56px)', color: 'var(--gold)', textShadow: '4px 4px 0 var(--ink)' }}>{live.managing ? 'Team changes' : 'Paused'}</span>
                {live.managing === 'you' ? null : live.onPlay ? (
                  <button className="btn primary large" onClick={live.onPlay}><Icon name="play" /> Resume</button>
                ) : null}
                <span style={{ color: 'var(--ground)', fontWeight: 700, fontSize: 14 }}>
                  {live.managing === 'you' ? 'The match is held for everyone while you make your changes below.'
                    : live.managing ? `${live.managing} is making changes. The match is held until they are done.`
                    : `${live.pausedBy ?? 'A manager'} paused the match${live.onPlay ? '' : '. Waiting for a manager to resume.'}`}
                </span>
                {live.playsOnAt != null && <PlaysOn at={live.playsOnAt} />}
              </div>
            )}
            {flash != null && !done && !rp && (
              <div key={flash} className={pen ? 'goal-flash pen' : 'goal-flash'}>
                <span className="px" style={{ fontSize: 96, color: 'var(--gold)', textShadow: '5px 5px 0 var(--ink)' }}>GOAL</span>
              </div>
            )}
          </div>
          {m && <Timeline m={m} minute={minute} second={second} seen={seen} htT={htT} />}
          </div>
          {m && live && (
            <div className="row match-controls">
              <div className="row">
              {live.onPlay && !live.halftime && !done && (
                live.paused ? (
                  <button className="btn primary" onClick={live.onPlay}><Icon name="play" /> Resume</button>
                ) : (
                  <button className="btn" disabled={!!pen} onClick={live.onPause}><Icon name="pause" /> Pause</button>
                )
              )}
              {live.onManage && (
                <button className="btn dark" disabled={!!pen} onClick={live.onManage} title="Subs, shape, roles and game plan. The match is held while you decide."><Icon name="shirt" /> Team management</button>
              )}
              </div>
              <div className="seg" role="group" aria-label="Speed">
                {(['slow', 'normal', 'fast'] as const).map((s) => (
                  <button key={s} aria-pressed={speed === s} disabled={!live.onSpeed || live.halftime || !!pen} onClick={() => live.onSpeed?.(s)} title={`About ${MATCH_MINUTES[s]} min for the whole match`}>{s[0].toUpperCase() + s.slice(1)}</button>
                ))}
              </div>
            </div>
          )}
          {m && !live && (
            <div className="row match-controls">
              <div className="row">
                {done ? (
                  <button className="btn dark" onClick={restart}><Icon name="play" /> Watch again</button>
                ) : (
                  <button className="btn primary" onClick={() => setPlaying(!playing)}>
                    <Icon name={playing ? 'pause' : 'play'} /> {playing ? 'Pause' : started ? 'Resume' : 'Kick off'}
                  </button>
                )}
                {cut && !live && <button className="btn" onClick={skipCut}><Icon name="skip" /> {pen ? 'Skip penalty' : 'Skip replay'}</button>}
                {!done && <button className="btn" onClick={skip}><Icon name="skip" /> Skip to result</button>}
              </div>
              {done && onContinue ? <button className="btn primary" onClick={onContinue}>Continue <Icon name="arrow" /></button> : (
                <div className="seg" role="group" aria-label="Speed">
                  {(['slow', 'normal', 'fast'] as const).map((s) => (
                    <button key={s} aria-pressed={speed === s} onClick={() => setSpeed(s)} title={`About ${MATCH_MINUTES[s]} min for the whole match`}>{s[0].toUpperCase() + s.slice(1)}</button>
                  ))}
                </div>
              )}
            </div>
          )}
          {!m && done && onContinue && (
            <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn primary" onClick={onContinue}>Continue <Icon name="arrow" /></button></div>
          )}
        </div>
          <section className="match-side" aria-label="Match details">
            <div className="panel match-card">
            <div className="deck-tabs" role="tablist">
              {([['commentary', 'Commentary'], ['stats', 'Stats'], ['lineups', 'Line-ups'], ['watching', watchers.length]] as const).map(([k, label]) => (
                <button key={k} role="tab" aria-selected={tab === k} aria-label={k === 'watching' ? `Watching: ${label}` : undefined} title={k === 'watching' ? 'Watching' : undefined} onClick={() => setTab(k)}>{k === 'watching' && <Icon name="user" size={12} />}{label}</button>
              ))}
            </div>
            {tab === 'commentary' && (feed.length && m ? (<>
              <NowLine line={rp ? null : feed[0]} ended={endOf(feed[0].e) <= vt} replay={rp} m={m} clubs={clubs} />
              <ol className="feed">
                {(rp ? feed : feed.slice(1)).map((l, i, list) => {
                  const ended = endOf(l.e) <= vt;
                  const goal = l.e.kind === 'goal' && ended;
                  return (
                    <li key={list.length - i} className={goal ? 'goal' : KEY.includes(l.e.kind) ? 'key' : l.tag ?? (l.e.importance >= 2 ? 'big' : undefined)}>
                      <span className="m">{clock(l.e)}</span>
                      <span>
                        {l.label && !goal && <span className="feed-tag">{l.label}</span>}
                        {l.lead}{l.tail && ended ? ` ${l.tail}` : ''}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </>) : <div className="pad"><div className="empty">{m ? 'Waiting for kick-off' : 'Replay unavailable'}</div></div>)}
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
                {started && <TopRatings m={m} vt={vt} clubs={clubs} finalLines={done && !live ? row.player_lines : undefined} />}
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
            </div>
          </section>
        </div>
        {live?.panel}
      </div>
    </>
  );
}

/** Counts down to the moment a paused match goes on by itself, because the next matchday waits for it. */
function PlaysOn({ at }: { at: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.ceil((at - now) / 1000));
  return <span style={{ color: 'var(--ground)', fontSize: 14 }}>Others are waiting, so it plays on in <span className="mono" style={{ fontWeight: 700, color: 'var(--gold)' }}>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span></span>;
}

/** Who scored for one side, under its name: "Kane 24', 61'". */
function Scorers({ goals, team, m }: { goals: MatchEvent[]; team: 0 | 1; m: MatchView | null }) {
  const by = new Map<string, string[]>();
  for (const g of goals) if (g.team === team) by.set(g.players[0], [...(by.get(g.players[0]) ?? []), clock(g)]);
  if (!by.size) return null;
  return <div className="scorers">{[...by].map(([id, at]) => `${m?.byId.get(id)?.shortName ?? 'Goal'} ${at.join(', ')}`).join(' · ')}</div>;
}

/** The match so far under the pitch: goals, cards and big chances that have already happened, never what is to come. */
function Timeline({ m, minute, second, seen, htT }: { m: MatchView; minute: number; second: boolean; seen: (e: MatchEvent) => boolean; htT: number | null }) {
  // stoppage time stays inside its own half
  const pos = (min: number, late: boolean) => `${(100 * (late ? Math.min(90, Math.max(45, min)) : Math.min(45, min))) / 90}%`;
  const marks = m.events.filter((e) => seen(e) && (e.kind === 'goal' || e.kind === 'yellow' || e.kind === 'red' || isBigChance(e)));
  const now = pos(minute, second);
  return (
    <div className="timeline">
      <span>0&apos;</span>
      <div className="track" role="img" aria-label="Match so far">
        <i className="done" style={{ width: now }} />
        <i className="half" />
        {marks.map((e, i) => {
          const kind = e.kind === 'goal' ? 'goal' : e.kind === 'red' || (e.kind === 'yellow' && e.importance >= 3) ? 'red' : e.kind === 'yellow' ? 'yellow' : 'chance';
          const what = { goal: 'Goal', red: 'Red card', yellow: 'Yellow card', chance: 'Big chance' }[kind];
          return <i key={i} className={kind} style={{ left: pos(e.minute, htT != null && (e.t ?? 0) > htT) }} title={`${clock(e)} ${what}: ${m.byId.get(e.players[0])?.shortName ?? ''}`}>{kind === 'goal' && <Icon name="ball" size={12} />}</i>;
        })}
        <i className="now" style={{ left: now }} />
      </div>
      <span>90&apos;</span>
    </div>
  );
}

/** Between highlights: the pitch is lightly shaded, the play goes on under it, and a small card fills up until the next highlight. */
function Waiting({ clock: time, spell, vt }: { clock: string; spell: { from: number; to: number } | null; vt: number }) {
  const filled = spell ? Math.min(5, 1 + Math.floor((5 * (vt - spell.from)) / (spell.to - spell.from))) : 5;
  return (
    <div className="between" data-on={!!spell} aria-hidden={!spell}>
      <div className="between-card">
        <span className="px t">{time}</span>
        <span className="stack" style={{ gap: 7 }}>
          <span className="px w">Waiting for next highlight</span>
          <span className="dots" aria-hidden="true">{[1, 2, 3, 4, 5].map((n) => <i key={n} data-on={n <= filled} />)}</span>
        </span>
      </div>
    </div>
  );
}

/** The newest commentary line, large at the top of the commentary. */
function NowLine({ line, ended, replay, m, clubs }: { line: Line | null; ended: boolean; replay: GoalReplay | null; m: MatchView; clubs: [Club, Club] }) {
  if (replay) {
    const g = replay.goal;
    const club = clubs[g.team];
    const scorer = m.byId.get(g.players[0])?.shortName ?? 'Goal';
    const assist = g.shot?.assist ? m.byId.get(g.shot.assist)?.shortName : null;
    return (
      <div className="now-line replay" aria-live="polite">
        <span className="m">{clock(g)}</span>
        <span><b>{scorer}</b> scores for {club.name}{assist ? `, set up by ${assist}` : ''}.</span>
      </div>
    );
  }
  if (!line) return <div className="now-line" />;
  const goal = line.e.kind === 'goal' && ended;
  return (
    <div key={line.at} className={`now-line ${goal ? 'goal' : line.tag ?? ''}`} aria-live="polite">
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
