'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PLAYED_COLUMNS, playedMatches } from '@/lib/played';
import { seasonState } from '@/lib/engine/season';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Loader, Crest, Icon, Logo, type IconName } from '@/components/ui';
import { CLUB_COLUMNS, FIXTURE_COLUMNS, LIVE_LITE, isLive, stageLabel, type LiveLite, MODE_LABEL, type Club, type Fixture, type Footballer, type Game, type Manager, type Pick, type SquadPlayer } from './types';
import { asLook, shortName } from '@/lib/kit';
import { Lobby } from './Lobby';
import { DraftRoom, DraftBoard } from './Draft';
import { TableTab } from './Hub';
import { KickOff } from './KickOff';
import { ClubSwitcher, OtherSquad } from './SquadView';
import { Lineup } from './Lineup';
import { Squads } from './Squads';
import { DraftRail, LobbyRail, MatchRail, TableRail } from './Rail';
import { ClubSheet, InviteSheet, LeaveDialog, LeaveForGood, Sheet, type Stage } from './Sheets';
import { TO_KICKOFF, useHere } from '@/components/here';
import { KICKOFF_PITCH } from '@/lib/live-shared';
import { useServerOffset } from './useServerOffset';
import { DemoMode } from './demo';
import { takenTo } from './taken';
import { ReadyWarning, type Missed } from './ReadyWarning';
import { useMoveOn } from './useMoveOn';
import { myMatchOn, useStayOnBack, waitingToPlay } from './staying';

// The game room: lobby, draft, season hub, squads and tables in one page.
// Realtime pushes every pick and status change to everyone in the game.

export type Tab = 'hub' | 'draft' | 'squad' | 'table';

export interface MatchLines { fixture_id: string; home_formation?: string | null; away_formation?: string | null; player_lines: { id: string; name: string; team: 0 | 1; minutes?: number; energy?: number; goals: number; assists: number; shots?: number; xg?: number; rating: number | null }[] }

const STEPS = ['Lobby', 'Draft'] as const;

/** One bar for the whole game. Setup (lobby, draft) shows the two steps and the
 *  invite code; the season room shows its own tabs and how far the season is. */
export function RoomBar({ game, myClub, tabs, current, onTab, onLeave, onInvite, onClub, onHome, season }: {
  game: Game; myClub?: Club; tabs: [Tab, string, IconName][]; current: Tab; onTab: (t: Tab) => void;
  onLeave?: () => void; onInvite: () => void; onClub?: () => void; onHome?: () => void; season?: { label: string; at: string };
}) {
  const [menu, setMenu] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [menu]);
  async function copyCode() {
    try { await navigator.clipboard.writeText(game.lobby_code); } catch { return onInvite(); }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }
  const setup = game.status === 'lobby' || game.status === 'drafting';
  const step = game.status === 'drafting' ? 1 : 0;
  return (
    <header className="appbar" style={{ position: 'relative', gap: 14 }}>
      {onHome ? (
        <button type="button" className="bar-home" aria-label="My games" onClick={onHome}>
          <Icon name="back" size={12} />
          <span style={{ display: 'inline-flex' }}><Logo size={15} /></span>
        </button>
      ) : (
        <Link href="/games" className="bar-home" aria-label="My games">
          <Icon name="back" size={12} />
          <span style={{ display: 'inline-flex' }}><Logo size={15} /></span>
        </Link>
      )}
      <span className="row" style={{ gap: 10, flexWrap: 'nowrap', minWidth: 0 }}>
        {myClub && <Crest primary={myClub.primary_color} secondary={myClub.secondary_color} look={myClub.club_look} size={22} />}
        <span style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{game.name}</span>
        <span className="tag line" style={{ color: 'var(--ground)', borderColor: 'var(--ink-2)' }}>{MODE_LABEL[game.mode]}</span>
      </span>
      {setup ? (
        <ol className="steps" aria-label="Setup">
          {STEPS.map((s, i) => (
            <li key={s} aria-current={i === step ? 'step' : undefined} data-done={i < step}>
              {i > 0 && <Icon name="arrow" size={12} color="var(--ink-2)" />}
              <span className="n">{i < step ? <Icon name="check" size={10} /> : i + 1}</span>{s}
            </li>
          ))}
        </ol>
      ) : !tabs.length ? <span style={{ flex: 1 }} /> : (
        <nav aria-label="Season" style={{ margin: '0 auto' }}>
          {tabs.map(([key, label, icon]) => (
            <button key={key} aria-current={current === key ? 'page' : undefined} onClick={() => onTab(key)}>
              <Icon name={icon} size={14} /> {label}
            </button>
          ))}
        </nav>
      )}
      <span ref={menuRef} className="row" style={{ gap: 8, padding: '10px 0', flexWrap: 'nowrap' }}>
        {game.status === 'lobby' ? (
          <>
            <button className="bar-chip" onClick={copyCode} aria-label={`Copy code ${game.lobby_code}`}>
              <span className="lbl" style={{ color: 'var(--muted)' }}>{copied ? 'Copied' : 'Code'}</span><span className="code" style={{ fontSize: 17 }}>{game.lobby_code}</span><Icon name={copied ? 'check' : 'copy'} size={12} />
            </button>
            <button className="btn small" onClick={onInvite}><Icon name="share" size={12} /> Invite</button>
          </>
        ) : setup || game.mode === 'quick' ? null : (
          <span className="bar-chip" style={game.status === 'finished' ? { background: 'var(--gold)', color: 'var(--ink)' } : { background: 'var(--pitch)' }}>
            <span className="lbl" style={{ color: game.status === 'finished' ? 'inherit' : 'var(--on-red)' }}>{season?.label ?? 'Finished'}</span>
            {season && <span className="px" style={{ fontSize: 15 }}>{season.at}</span>}
          </span>
        )}
        <button className="icon-btn" aria-label="Game menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="list" size={14} /></button>
      {menu && (
        <div className="room-menu">
          {onHome ? <button onClick={() => { setMenu(false); onHome(); }}><Icon name="home" size={12} /> Home</button>
            : <Link href="/games"><Icon name="home" size={12} /> Home</Link>}
          {onClub && <button onClick={() => { setMenu(false); onClub(); }}><Icon name="shirt" size={12} /> Edit club</button>}
          {onLeave && (
            <button style={{ color: 'var(--red)' }} onClick={() => { setMenu(false); onLeave(); }}>
              <Icon name="out" size={12} /> {game.status === 'lobby' ? 'Leave lobby' : game.status === 'finished' || game.status === 'cancelled' ? 'Remove game' : 'Leave for good'}
            </button>
          )}
        </div>
      )}
      </span>
    </header>
  );
}

/** A whole game handed in up front (the staff screen viewer): nothing loads or writes. */
export interface DemoRoom {
  game: Game; clubs: Club[]; picks: Pick[]; fixtures: Fixture[]; pool: Footballer[]; managers: Map<string, Manager>;
  matches: MatchLines[]; lives: LiveLite[]; squad: SquadPlayer[]; tab?: Tab; viewClub?: string; draftView?: 'board' | 'players'; sheet?: 'invite' | 'club';
}

export function GameRoom({ gameId, userId, demo }: { gameId: string; userId: string; demo?: DemoRoom }) {
  const supabase = useMemo(() => createClient(), []);
  const [game, setGame] = useState<Game | null>(demo?.game ?? null);
  const [clubs, setClubs] = useState<Club[]>(demo?.clubs ?? []);
  const [picks, setPicks] = useState<Pick[]>(demo?.picks ?? []);
  const [fixtures, setFixtures] = useState<Fixture[]>(demo?.fixtures ?? []);
  const [pool, setPool] = useState<Footballer[]>(demo?.pool ?? []);
  const [managers, setManagers] = useState<Map<string, Manager>>(demo?.managers ?? new Map());
  const [matches, setMatches] = useState<MatchLines[]>(demo?.matches ?? []);
  const [lives, setLives] = useState<LiveLite[]>(demo?.lives ?? []);
  const [squad, setSquad] = useState<SquadPlayer[]>(demo?.squad ?? []);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab | null>(demo?.tab ?? null);
  const [sheet, setSheet] = useState<'invite' | 'club' | 'lineup' | { squad: string } | null>(demo?.sheet ?? null);
  const [viewClub, setViewClub] = useState<string | null>(demo?.viewClub ?? null);
  const router = useRouter();
  const offset = useServerOffset();

  const load = useCallback(async () => {
    const [g, c, p, f, lv] = await Promise.all([
      supabase.from('games').select('*').eq('id', gameId).maybeSingle(),
      supabase.from('clubs').select(CLUB_COLUMNS).eq('game_id', gameId),
      supabase.from('draft_picks').select('id, club_id, footballer_id, pick_no, price_m, auto').eq('game_id', gameId).order('pick_no'),
      supabase.from('fixtures').select(FIXTURE_COLUMNS).eq('game_id', gameId).order('matchday'),
      supabase.from('live_matches').select(LIVE_LITE).eq('game_id', gameId),
    ]);
    setLives((lv.data ?? []) as LiveLite[]);
    if (!g.error && !g.data) setGame(null);
    if (g.error || !g.data) return setErr('You have left this game, or it is not there any more.');
    setGame(g.data as Game);
    setClubs((c.data ?? []) as Club[]);
    setPicks(p.data ?? []);
    setFixtures((f.data ?? []) as Fixture[]);
    const list = (c.data ?? []) as Club[];
    const owners = list.map((x) => x.owner_id).filter(Boolean) as string[];
    const { data: profs } = owners.length
      ? await supabase.from('profiles').select('id, display_name, manager_look, is_staff').in('id', owners)
      : { data: [] as { id: string; display_name: string | null; manager_look: unknown; is_staff: boolean }[] };
    const byId = new Map((profs ?? []).map((x) => [x.id, x]));
    setManagers(new Map(list.map((x): [string, Manager] => {
      if (x.is_bot || !x.owner_id) return [x.id, { name: x.manager_name ?? 'Bot', look: asLook(x.manager_look), bot: true }];
      const pr = byId.get(x.owner_id);
      return [x.id, { name: shortName(pr?.display_name ?? 'Manager'), look: asLook(pr?.manager_look), bot: false, staff: !!pr?.is_staff }];
    })));
    if ((f.data ?? []).some((x) => x.status === 'played')) {
      const { data } = await supabase.from('matches').select(PLAYED_COLUMNS).eq('game_id', gameId);
      setMatches((data ?? []) as unknown as MatchLines[]);
    }
  }, [supabase, gameId]);

  const isDemo = !!demo;
  useEffect(() => {
    if (isDemo) return;
    // load() only sets state after its queries resolve
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    (async () => {
      // The API returns at most 1000 rows per request, so page through the pool.
      // The first three pages (the whole pool today) are asked for at once.
      const page = (from: number) => supabase
        .from('footballers')
        .select('id, name, short_name, nation, roles, price_m, club, overall, position, form, season_stats, attrs')
        .order('price_m', { ascending: false })
        .order('id')
        .range(from, from + 999)
        .then(({ data }) => (data ?? []) as Footballer[]);
      const all: Footballer[] = [];
      const first = await Promise.all([0, 1000, 2000].map(page));
      for (const d of first) all.push(...d);
      if (first[2].length === 1000) {
        for (let from = 3000; ; from += 1000) {
          const d = await page(from);
          all.push(...d);
          if (d.length < 1000) break;
        }
      }
      setPool(all);
    })();
    const ch = supabase
      .channel(`game:${gameId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${gameId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'clubs', filter: `game_id=eq.${gameId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'draft_picks', filter: `game_id=eq.${gameId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'fixtures', filter: `game_id=eq.${gameId}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_matches', filter: `game_id=eq.${gameId}` }, load)
      // catch up on what changed before the channel was open, or while it was down
      .subscribe((status) => { if (status === 'SUBSCRIBED') load(); });
    return () => {
      supabase.removeChannel(ch);
    };
  }, [supabase, gameId, load, isDemo]);

  const myClub = clubs.find((c) => c.owner_id === userId);
  const myPickIds = useMemo(
    () => picks.filter((p) => p.club_id === myClub?.id).map((p) => p.footballer_id).sort().join(','),
    [picks, myClub?.id],
  );
  useEffect(() => {
    if (isDemo || !myPickIds || game?.status === 'lobby') return;
    supabase
      .from('footballers')
      .select('id, name, short_name, nation, roles, attrs, overall, kit_number, foot, weak_foot, traits')
      .in('id', myPickIds.split(','))
      .then(({ data }) => setSquad((data ?? []) as SquadPlayer[]));
  }, [supabase, game?.status, myPickIds, isDemo]);

  // a game played again waits for the managers who were in the last one
  const rematchOf = game?.status === 'lobby' ? game.rematch_of ?? null : null;
  const [lastClubs, setLastClubs] = useState<{ name: string; owner_id: string }[]>([]);
  useEffect(() => {
    if (!rematchOf || isDemo) return;
    supabase.from('clubs').select('name, owner_id').eq('game_id', rematchOf).not('owner_id', 'is', null)
      .then(({ data }) => setLastClubs(data ?? []));
  }, [supabase, rematchOf, userId, isDemo]);
  const missing = rematchOf ? lastClubs.filter((l) => !clubs.some((c) => c.owner_id === l.owner_id)).map((l) => l.name) : [];
  const awaited = missing.length > 2 ? `${missing.length} managers` : missing.join(' and ') || null;

  // Bot vs bot fixtures play themselves: when one is up next, ask the server to
  // play it (it plays every bot-only fixture up to the next human match).
  const botsDue = useMemo(() => {
    if (game?.status !== 'in_season') return null;
    const bots = new Set(clubs.filter((c) => c.is_bot).map((c) => c.id));
    const open = fixtures.filter((f) => f.status !== 'played');
    if (!open.length) return null;
    const next = Math.min(...open.map((f) => f.matchday));
    const due = open.some((f) => f.matchday === next && f.status === 'scheduled' && bots.has(f.home_club_id) && bots.has(f.away_club_id));
    return due ? `${next}:${open.length}` : null;
  }, [game?.status, clubs, fixtures]);
  useEffect(() => {
    if (!botsDue || isDemo) return;
    fetch(`/api/games/${gameId}/play-bots`, { method: 'POST' }).then(() => load(), () => {});
  }, [botsDue, gameId, load, isDemo]);

  useMoveOn(gameId, clubs, fixtures, lives, isDemo);

  // I have nothing left to play this matchday and others haven't started: that puts them on the clock.
  const heldUp = useMemo(() => {
    const me = clubs.find((c) => c.owner_id === userId);
    if (game?.status !== 'in_season' || !me) return null;
    const open = fixtures.filter((f) => f.status !== 'played');
    const next = Math.min(...open.map((f) => f.matchday));
    const day = open.filter((f) => f.matchday === next);
    if (day.some((f) => f.home_club_id === me.id || f.away_club_id === me.id)) return null;
    const bot = (id: string) => !!clubs.find((c) => c.id === id)?.is_bot;
    const ids = day.filter((f) => f.status === 'scheduled' && !(bot(f.home_club_id) && bot(f.away_club_id)) && f.stage !== 'final' && !lives.some((l) => l.fixture_id === f.id && (l.starts_at || l.held_left != null))).map((f) => f.id);
    return ids.length ? ids.sort().join() : null;
  }, [game?.status, clubs, fixtures, lives, userId]);
  useEffect(() => {
    if (!heldUp || isDemo) return;
    fetch(`/api/games/${gameId}/start-clock`, { method: 'POST' }).then(() => load(), () => {});
  }, [heldUp, gameId, load, isDemo]);

  // When my match kicks off (both managers confirmed), take me to it.
  const myClubId = myClub?.id;
  useEffect(() => {
    if (!myClubId || isDemo) return;
    const kick = lives.find((l) => l.phase === 'first_half' && Date.now() - Date.parse(l.phase_at) < 30_000
      && fixtures.some((f) => f.id === l.fixture_id && (f.home_club_id === myClubId || f.away_club_id === myClubId)));
    if (!kick || takenTo.has(kick.fixture_id)) return;
    // The kick-off screen counts down first; the pitch is up just before the match starts.
    const t = setTimeout(() => { takenTo.add(kick.fixture_id); router.push(`/games/${gameId}/match/${kick.fixture_id}`); }, Math.max(0, Date.parse(kick.anchor_at ?? kick.phase_at) - KICKOFF_PITCH * 1000 - Date.now() - offset));
    return () => clearTimeout(t);
  }, [lives, fixtures, myClubId, gameId, router, isDemo, offset]);

  // Both ready and still not off (the other manager left, or two matches wanted the same manager): asked again.
  const mineUp = myClubId && game?.status === 'in_season' ? fixtures.find((f) => f.status !== 'played' && (f.home_club_id === myClubId || f.away_club_id === myClubId)) : undefined;
  const upLive = mineUp && lives.find((l) => l.fixture_id === mineUp.id);
  const okSide = (id: string, ready: boolean) => ready || !!clubs.find((c) => c.id === id)?.is_bot;
  const stuck = mineUp && upLive?.phase === 'pregame' && okSide(mineUp.home_club_id, upLive.home_ready) && okSide(mineUp.away_club_id, upLive.away_ready) ? mineUp.id : null;
  useEffect(() => {
    if (!stuck || isDemo) return;
    const t = setInterval(() => { fetch(`/api/fixtures/${stuck}/live`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'ready' }) }).catch(() => {}); }, 4000);
    return () => clearInterval(t);
  }, [stuck, isDemo]);
  useEffect(() => { if (mineUp && !isDemo) router.prefetch(`/games/${gameId}/match/${mineUp.id}`); }, [mineUp, gameId, router, isDemo]);

  // Managers who are playing in another game: their clock here is on hold.
  const [elsewhere, setElsewhere] = useState<string[]>([]);
  const upId = mineUp?.id;
  useEffect(() => {
    if (!upId || isDemo) return;
    const read = () => { supabase.rpc('managers_elsewhere', { p_game_id: gameId }).then(({ data }) => { if (data) setElsewhere(data as string[]); }); };
    read();
    const t = setInterval(read, 8000);
    return () => clearInterval(t);
  }, [supabase, gameId, upId, isDemo]);

  // The season ends while I'm here: everyone goes to the champions, on the last match's result.
  const was = useRef<string | null>(null);
  useEffect(() => () => { was.current = null; }, []);
  useEffect(() => {
    if (!game || isDemo) return;
    const before = was.current;
    was.current = game.status;
    if (before !== 'in_season' || game.status !== 'finished' || game.mode === 'quick') return;
    const last = Math.max(...fixtures.map((f) => f.matchday));
    const day = fixtures.filter((f) => f.matchday === last);
    const f = day.find((x) => x.home_club_id === myClubId || x.away_club_id === myClubId) ?? day[0];
    if (f?.status === 'played') router.push(`/games/${gameId}/match/${f.id}?end=1`);
    else was.current = before; // the fixtures come a moment later
  }, [game, fixtures, myClubId, gameId, router, isDemo]);

  async function kickOff(fixtureId: string) {
    setErr(null);
    if (demo) return;
    const res = await fetch(`/api/fixtures/${fixtureId}/live`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'ready' }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setErr(body.error ?? 'Could not kick off');
  }

  // In the lobby, the draft and the wait for kick-off, going out is always asked first:
  // the logo, My games and the browser's Back all open the same question.
  const [leaving, setLeaving] = useState<'home' | 'good' | null>(null);
  const playing = game && myClub ? myMatchOn(game, myClub.id, fixtures, lives) : undefined;
  const stage: Stage | null = !game || !myClub ? null : game.status === 'lobby' || game.status === 'drafting' ? game.status : playing ? 'match' : waitingToPlay(game, myClub.id, fixtures, lives) ? 'kickoff' : null;
  useStayOnBack(isDemo || !game ? null : !!stage, () => setLeaving('home'));
  // From Ready to the result there is only the match: no tabs to wander off to.
  const closed = stage === 'kickoff' || stage === 'match';
  const inSetup = game?.status === 'lobby' || game?.status === 'drafting';
  const current: Tab = inSetup ? 'draft' : closed ? 'hub' : tab ?? 'hub';
  useHere(!game || inSetup || current === 'hub' ? gameId : null);
  useEffect(() => {
    const go = () => { setTab('hub'); setSheet(null); };
    window.addEventListener(TO_KICKOFF, go);
    return () => window.removeEventListener(TO_KICKOFF, go);
  }, []);

  /** Not ready any more: the lineup is being changed. */
  async function standDown(fixtureId: string) {
    if (demo) return;
    await fetch(`/api/fixtures/${fixtureId}/live`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'unready' }) }).catch(() => {});
  }

  useEffect(() => {
    if (!err || !game) return;
    const t = setTimeout(() => setErr(null), 5000);
    return () => clearTimeout(t);
  }, [err, game]);

  async function call(fn: string, args: Record<string, unknown>, quiet = false) {
    if (!quiet) setErr(null);
    if (demo) return true;
    const { error } = await supabase.rpc(fn, args);
    if (error && !quiet) setErr(error.message);
    return !error;
  }

  async function leave() {
    setErr(null);
    if (demo) return;
    const { error } = await supabase.rpc('leave_game', { p_game_id: gameId });
    if (error) { setLeaving(null); return setErr(error.message); }
    router.replace('/games');
    router.refresh();
  }

  if (err && !game) {
    return (
      <div className="narrow">
        <div className="empty">{err}</div>
        <p><Link className="btn" href="/games"><Icon name="home" /> Home</Link></p>
      </div>
    );
  }
  if (!game) return <Loader />;

  const setup = game.status === 'lobby' || game.status === 'drafting';
  const open = fixtures.filter((f) => f.status !== 'played');
  const quick = game.mode === 'quick';
  const tabs: [Tab, string, IconName][] = quick || closed
    ? []
    : [['hub', game.status === 'finished' ? 'Result' : 'Next match', 'ball'], ['table', game.mode === 'tournament' ? 'Tournament' : 'Table', 'chart'], ['squad', 'Your squad', 'shirt'], ['draft', 'Draft', 'list']];
  // Ready-up for my next match, used by the lineup page (the Kick-off tab has its own).
  const myNext = myClub && game.status === 'in_season' ? fixtures.find((f) => f.status !== 'played' && (f.home_club_id === myClub.id || f.away_club_id === myClub.id)) : undefined;
  const nextDay = open.length ? Math.min(...open.map((f) => f.matchday)) : undefined;
  const readyUp = myNext && myNext.matchday === nextDay ? (() => {
    const lv = lives.find((l) => l.fixture_id === myNext.id);
    const home = myNext.home_club_id === myClub!.id;
    const me = !!lv && (home ? lv.home_ready : lv.away_ready);
    const them = clubs.find((c) => c.id === (home ? myNext.away_club_id : myNext.home_club_id));
    const themReady = !!lv && !them?.is_bot && (home ? lv.away_ready : lv.home_ready);
    const startsAt = !me && lv?.phase === 'pregame' ? lv.starts_at : null;
    const deadline = startsAt ?? (!me && !themReady && !them?.is_bot && !isLive(lv) ? game.cancel_at : null) ?? null;
    return {
      // on the clock: it starts without me unless I'm ready (the Kick-off tab says so itself)
      startsAt, deadline, them: them?.name ?? 'your opponent',
      missed: (startsAt ? (themReady ? 'starts' : 'simulated') : 'cancelled') as Missed,
      state: (me || isLive(lv) ? 'waiting' : 'can') as 'can' | 'waiting',
      go: async () => { await kickOff(myNext.id); setTab('hub'); setSheet(null); },
      hold: () => standDown(myNext.id),
      back: () => setTab('hub'),
    };
  })() : undefined;
  const mySeason = myClub && seasonState(playedMatches(myClub.id, fixtures.filter((f) => f.status === 'played' && (f.home_club_id === myClub.id || f.away_club_id === myClub.id)).sort((a, b) => a.matchday - b.matchday), matches));
  const byId = new Map(pool.map((f) => [f.id, f]));
  const theirs = sheet && typeof sheet === 'object' ? clubs.find((c) => c.id === sheet.squad) : undefined;
  const lastDay = fixtures.length ? Math.max(...fixtures.map((f) => f.matchday)) : 0;
  const today = open.find((f) => f.matchday === nextDay);
  const season = game.status === 'in_season' && today ? (today.stage === 'semi' || today.stage === 'final' ? { label: 'Round', at: stageLabel(today) } : { label: 'Matchday', at: `${today.matchday}/${lastDay}` }) : undefined;

  return (
    <DemoMode.Provider value={!!demo}>
      <RoomBar game={game} myClub={myClub} tabs={tabs} current={current} onTab={setTab} season={season}
        onLeave={myClub ? () => setLeaving('good') : undefined} onInvite={() => setSheet('invite')} onHome={stage ? () => setLeaving('home') : undefined} onClub={game.status === 'lobby' && myClub ? () => setSheet('club') : undefined} />
      {err && <div className="toast" role="alert" onClick={() => setErr(null)}>{err}</div>}

      <div className="room">
        {game.status === 'lobby' && <LobbyRail game={game} clubs={clubs} managers={managers} userId={userId} call={call} onInvite={() => setSheet('invite')} />}
        {game.status === 'drafting' && <DraftRail game={game} clubs={clubs} picks={picks} byId={byId} managers={managers} userId={userId} />}
        {!setup && (quick
          ? <MatchRail cancelled={game.status === 'cancelled'} clubs={clubs} fixtures={fixtures} managers={managers} userId={userId} />
          : <TableRail clubs={clubs} fixtures={fixtures} managers={managers} userId={userId} />)}
        <div className="room-main">
          {game.status === 'lobby' && <Lobby awaited={awaited} game={game} clubs={clubs} managers={managers} userId={userId} call={call} onEditClub={() => setSheet('club')} onInvite={() => setSheet('invite')} onStart={() => call('start_draft', { p_game_id: gameId })} />}
          {game.status === 'drafting' && <DraftRoom game={game} clubs={clubs} picks={picks} pool={pool} userId={userId} call={call} managers={managers} startView={demo?.draftView} />}
          {!setup && current === 'draft' && <DraftBoard game={game} clubs={clubs} picks={picks} pool={pool} />}
          {!setup && current === 'squad' && (
            myClub && squad.length >= 11 && (!viewClub || viewClub === myClub.id)
              ? <Lineup key={`${myClub.id}:${squad.length}`} club={myClub} squad={squad} onSaved={load} readOnly={game.status === 'finished' || game.status === 'cancelled'} ready={readyUp} season={mySeason}
                  header={<ClubSwitcher clubs={clubs} current={myClub} myClubId={myClub.id} managers={managers} onPick={setViewClub} />} />
              : myClub || viewClub
                ? (() => {
                    const c = clubs.find((x) => x.id === viewClub) ?? myClub!;
                    return (
                      <div className="page">
                        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 20 }}>
                          <ClubSwitcher clubs={clubs} current={c} myClubId={myClub?.id} managers={managers} onPick={setViewClub} />
                        </div>
                        <OtherSquad club={c} picks={picks} byId={byId} manager={managers.get(c.id)} />
                      </div>
                    );
                  })()
                : <Squads game={game} clubs={clubs} picks={picks} pool={pool} managers={managers} userId={userId} />
          )}
          {!setup && current === 'hub' && (
            <KickOff game={game} clubs={clubs} fixtures={fixtures} lives={lives} picks={picks} byId={byId} managers={managers} myClub={myClub} userId={userId} squadSize={squad.length} elsewhere={elsewhere} onLineup={() => setSheet('lineup')} onTheirSquad={(id) => setSheet({ squad: id })} onKickOff={kickOff} />
          )}
          {!setup && current === 'table' && !quick && <TableTab game={game} clubs={clubs} fixtures={fixtures} matches={matches} lives={lives} myClub={myClub} onKickOff={() => setTab('hub')} />}
        </div>
      </div>

      {readyUp?.deadline && (
        <ReadyWarning at={readyUp.deadline} missed={readyUp.missed} them={readyUp.them} lineupSet={myClub?.starting_xi?.length === 11}
          editing={sheet === 'lineup' || current === 'squad'} onReady={readyUp.go} onLineup={() => { setViewClub(null); setSheet('lineup'); }} />
      )}
      {leaving === 'home' && stage && <LeaveDialog stage={stage} onStay={() => setLeaving(null)} />}
      {leaving === 'good' && <LeaveForGood status={game.status} onStay={() => setLeaving(null)} onLeave={leave} />}
      {sheet === 'invite' && <InviteSheet game={game} onClose={() => setSheet(null)} />}
      {sheet === 'lineup' && myClub && squad.length >= 11 && (
        <Sheet title="Your lineup" onClose={() => setSheet(null)} width={1280} firm>
          <Lineup key={`${myClub.id}:${squad.length}`} club={myClub} squad={squad} onSaved={load} ready={readyUp} season={mySeason} onClose={() => setSheet(null)} />
        </Sheet>
      )}
      {theirs && (
        <Sheet title={theirs.name} onClose={() => setSheet(null)} width={1120}>
          <OtherSquad club={theirs} picks={picks} byId={byId} manager={managers.get(theirs.id)} />
        </Sheet>
      )}
      {sheet === 'club' && myClub && <ClubSheet club={myClub} onClose={() => setSheet(null)} onSaved={load} />}
    </DemoMode.Provider>
  );
}
