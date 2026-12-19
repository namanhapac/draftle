'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Crest, Icon, Wordmark, type IconName } from '@/components/ui';
import { CLUB_COLUMNS, FIXTURE_COLUMNS, LIVE_LITE, type LiveLite, MODE_LABEL, type Club, type Fixture, type Footballer, type Game, type Manager, type Pick, type SquadPlayer } from './types';
import { asLook, shortName } from '@/lib/kit';
import { Lobby } from './Lobby';
import { DraftRoom, DraftBoard } from './Draft';
import { Hub, TablesAndFixtures } from './Hub';
import { Lineup } from './Lineup';
import { Squads } from './Squads';

// The game room: lobby, draft, season hub, squads and tables in one page.
// Realtime pushes every pick and status change to everyone in the game.

export type Tab = 'hub' | 'draft' | 'squad' | 'table';

export interface MatchLines { fixture_id: string; player_lines: { id: string; name: string; team: 0 | 1; goals: number; assists: number; rating: number | null }[] }

export function RoomBar({ game, myClub, tabs, current, onTab, onLeave }: { game: Game; myClub?: Club; tabs: [Tab, string, IconName][]; current: Tab; onTab: (t: Tab) => void; onLeave?: () => void }) {
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(t);
  }, [confirming]);
  return (
    <header className="appbar">
      <Wordmark size={20} dark />
      <span className="sep" />
      <Link href="/games" className="row" style={{ gap: 10 }}>
        {myClub && <Crest primary={myClub.primary_color} secondary={myClub.secondary_color} look={myClub.club_look} size={22} />}
        <span style={{ fontWeight: 700 }}>{game.name}</span>
        <span className="tag line" style={{ color: 'var(--ground)', borderColor: 'var(--ink-2)' }}>{MODE_LABEL[game.mode]}</span>
      </Link>
      {tabs.length > 0 && (
        <nav aria-label="Game">
          {tabs.map(([key, label, icon]) => (
            <button key={key} aria-current={current === key ? 'page' : undefined} onClick={() => onTab(key)}>
              <Icon name={icon} size={14} /> {label}
            </button>
          ))}
        </nav>
      )}
      {onLeave && (
        <button
          className={confirming ? 'btn small primary' : 'btn small'}
          style={{ marginLeft: tabs.length > 0 ? 0 : 'auto' }}
          onClick={() => (confirming ? onLeave() : setConfirming(true))}
        >
          <Icon name="out" size={12} /> {confirming ? 'Sure? Leave' : game.status === 'lobby' ? 'Leave lobby' : 'Leave game'}
        </button>
      )}
    </header>
  );
}

export function GameRoom({ gameId, userId }: { gameId: string; userId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [game, setGame] = useState<Game | null>(null);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [pool, setPool] = useState<Footballer[]>([]);
  const [managers, setManagers] = useState<Map<string, Manager>>(new Map());
  const [matches, setMatches] = useState<MatchLines[]>([]);
  const [lives, setLives] = useState<LiveLite[]>([]);
  const [squad, setSquad] = useState<SquadPlayer[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab | null>(null);
  const router = useRouter();

  const load = useCallback(async () => {
    const [g, c, p, f, lv] = await Promise.all([
      supabase.from('games').select('*').eq('id', gameId).maybeSingle(),
      supabase.from('clubs').select(CLUB_COLUMNS).eq('game_id', gameId),
      supabase.from('draft_picks').select('id, club_id, footballer_id, pick_no, price_m, auto').eq('game_id', gameId).order('pick_no'),
      supabase.from('fixtures').select(FIXTURE_COLUMNS).eq('game_id', gameId).order('matchday'),
      supabase.from('live_matches').select(LIVE_LITE).eq('game_id', gameId),
    ]);
    setLives((lv.data ?? []) as LiveLite[]);
    if (g.error || !g.data) return setErr('Game not found, or you are not in it.');
    setGame(g.data as Game);
    setClubs((c.data ?? []) as Club[]);
    setPicks(p.data ?? []);
    setFixtures((f.data ?? []) as Fixture[]);
    const list = (c.data ?? []) as Club[];
    const owners = list.map((x) => x.owner_id).filter(Boolean) as string[];
    const { data: profs } = owners.length
      ? await supabase.from('profiles').select('id, display_name, manager_look').in('id', owners)
      : { data: [] as { id: string; display_name: string | null; manager_look: unknown }[] };
    const byId = new Map((profs ?? []).map((x) => [x.id, x]));
    setManagers(new Map(list.map((x): [string, Manager] => {
      if (x.is_bot || !x.owner_id) return [x.id, { name: x.manager_name ?? 'Bot', look: asLook(x.manager_look), bot: true }];
      const pr = byId.get(x.owner_id);
      return [x.id, { name: shortName(pr?.display_name ?? 'Manager'), look: asLook(pr?.manager_look), bot: false }];
    })));
    if ((f.data ?? []).some((x) => x.status === 'played')) {
      const { data } = await supabase.from('matches').select('fixture_id, player_lines').eq('game_id', gameId);
      setMatches((data ?? []) as MatchLines[]);
    }
  }, [supabase, gameId]);

  useEffect(() => {
    // load() only sets state after its queries resolve
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
    (async () => {
      // The API returns at most 1000 rows per request, so page through the pool.
      const all: Footballer[] = [];
      for (let from = 0; ; from += 1000) {
        const { data } = await supabase
          .from('footballers')
          .select('id, name, short_name, nation, roles, price_m, club, overall, position, form, season_stats')
          .order('price_m', { ascending: false })
          .order('id')
          .range(from, from + 999);
        all.push(...(data ?? []));
        if (!data || data.length < 1000) break;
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
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [supabase, gameId, load]);

  const myClub = clubs.find((c) => c.owner_id === userId);
  const myPickIds = useMemo(
    () => picks.filter((p) => p.club_id === myClub?.id).map((p) => p.footballer_id).sort().join(','),
    [picks, myClub?.id],
  );
  useEffect(() => {
    if (!myPickIds || game?.status === 'lobby') return;
    supabase
      .from('footballers')
      .select('id, name, short_name, nation, roles, attrs, overall, kit_number')
      .in('id', myPickIds.split(','))
      .then(({ data }) => setSquad((data ?? []) as SquadPlayer[]));
  }, [supabase, game?.status, myPickIds]);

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
    if (!botsDue) return;
    fetch(`/api/games/${gameId}/play-bots`, { method: 'POST' }).then(() => load(), () => {});
  }, [botsDue, gameId, load]);

  // When my match kicks off (both managers confirmed), take me to it.
  const myClubId = myClub?.id;
  useEffect(() => {
    if (!myClubId) return;
    const kick = lives.find((l) => l.phase === 'first_half' && Date.now() - Date.parse(l.phase_at) < 30_000
      && fixtures.some((f) => f.id === l.fixture_id && (f.home_club_id === myClubId || f.away_club_id === myClubId)));
    if (kick) router.push(`/games/${gameId}/match/${kick.fixture_id}`);
  }, [lives, fixtures, myClubId, gameId, router]);

  async function kickOff(fixtureId: string) {
    setErr(null);
    const res = await fetch(`/api/fixtures/${fixtureId}/live`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'ready' }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return setErr(body.error ?? 'Could not kick off');
    router.push(`/games/${gameId}/match/${fixtureId}`);
  }

  useEffect(() => {
    if (!err || !game) return;
    const t = setTimeout(() => setErr(null), 5000);
    return () => clearTimeout(t);
  }, [err, game]);

  async function call(fn: string, args: Record<string, unknown>, quiet = false) {
    if (!quiet) setErr(null);
    const { error } = await supabase.rpc(fn, args);
    if (error && !quiet) setErr(error.message);
  }

  async function leave() {
    setErr(null);
    const { error } = await supabase.rpc('leave_game', { p_game_id: gameId });
    if (error) return setErr(error.message);
    router.push('/games');
    router.refresh();
  }

  if (err && !game) {
    return (
      <div className="narrow">
        <div className="empty">{err}</div>
        <p><Link className="btn" href="/games"><Icon name="back" /> My games</Link></p>
      </div>
    );
  }
  if (!game) return <div className="page"><span className="lbl">Loading</span></div>;

  const defaultTab: Tab = game.status === 'drafting' ? 'draft' : 'hub';
  const current = tab ?? defaultTab;
  const tabs: [Tab, string, IconName][] =
    game.status === 'drafting'
      ? [['draft', 'Draft', 'list'], ['squad', 'Squads', 'shirt']]
      : [['hub', 'Hub', 'home'], ['squad', 'Squad', 'shirt'], ['table', 'Table', 'chart'], ['draft', 'Draft', 'list']];

  return (
    <>
      <RoomBar game={game} myClub={myClub} tabs={game.status === 'lobby' ? [] : tabs} current={current} onTab={setTab} onLeave={myClub ? leave : undefined} />
      {err && <div className="toast" role="alert" onClick={() => setErr(null)}>{err}</div>}

      {game.status === 'lobby' && <Lobby game={game} clubs={clubs} managers={managers} userId={userId} call={call} onStart={() => call('start_draft', { p_game_id: gameId })} />}

      {game.status !== 'lobby' && current === 'draft' && (
        game.status === 'drafting'
          ? <DraftRoom game={game} clubs={clubs} picks={picks} pool={pool} userId={userId} call={call} managers={managers} />
          : <DraftBoard game={game} clubs={clubs} picks={picks} pool={pool} />
      )}
      {game.status !== 'lobby' && current === 'squad' && (
        game.status !== 'drafting' && myClub && squad.length >= 11
          ? <Lineup key={`${myClub.id}:${squad.length}`} club={myClub} squad={squad} onSaved={load} readOnly={game.status === 'finished'} />
          : <Squads game={game} clubs={clubs} picks={picks} pool={pool} managers={managers} userId={userId} />
      )}
      {(game.status === 'in_season' || game.status === 'finished') && current === 'hub' && (
        <Hub game={game} clubs={clubs} fixtures={fixtures} matches={matches} lives={lives} myClub={myClub} squadSize={squad.length} onTab={setTab} onKickOff={kickOff} />
      )}
      {(game.status === 'in_season' || game.status === 'finished') && current === 'table' && (
        <TablesAndFixtures game={game} clubs={clubs} fixtures={fixtures} myClub={myClub} lives={lives} />
      )}
    </>
  );
}
