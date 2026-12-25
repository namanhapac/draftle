'use client';
// One screen of the staff screen viewer, full page, drawn from sample data.
// The viewer page shows this inside a frame at the chosen width.
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { asLook, shortName } from '@/lib/kit';
import { GameRoom } from '../../../games/[id]/GameRoom';
import { Viewer, type DemoMatch, type MatchRow } from '../../../games/[id]/match/[fixtureId]/Viewer';
import { CLUB_COLUMNS, FIXTURE_COLUMNS, type Club, type Fixture, type Footballer } from '../../../games/[id]/types';
import { replayable } from '@/lib/engine-server/run';
import type { LiveRow } from '@/lib/engine-server/live';
import { readOpts, type Opts } from '../screens';
import { buildRoom, type Me } from '../sample';
import { Result } from '../../../games/[id]/match/[fixtureId]/Result';
import { Loader } from '@/components/ui';

const Note = ({ text }: { text: string }) => text.startsWith('Loading') ? <Loader label={text} /> : <div className="page"><span className="lbl">{text}</span></div>;

interface Sample { fixture: Fixture; clubs: [Club, Club]; row: MatchRow }

function matchDemo(o: Opts, s: Sample, me: Me): DemoMatch {
  const now = Date.now();
  const inGame = o.you !== 'watch';
  const [h, a] = s.clubs;
  const clubs: [Club, Club] = [{ ...h, owner_id: inGame ? me.id : 'demo-user-1', is_bot: false, starting_xi: s.row.home_sheet.startingXI }, { ...a, owner_id: null, is_bot: true }];
  const base: LiveRow = {
    fixture_id: s.fixture.id, game_id: 'demo-game', phase: 'pregame', home_ready: false, away_ready: true, seed: Number(s.row.seed),
    home_sheet: s.row.home_sheet, away_sheet: s.row.away_sheet, ht_changes: {}, ht_home_ready: false, ht_away_ready: true,
    speed: 'normal', anchor_vt: 0, anchor_at: null, phase_at: new Date(now).toISOString(), paused: false, paused_by: null,
    changes: [], managing: null, starts_at: null, injury: null,
  };
  const at = (ms: number) => new Date(now + ms).toISOString();
  const watchers: DemoMatch['watchers'] = [
    ...(inGame ? [{ uid: me.id, name: me.name, role: 'home' as const }] : [{ uid: 'demo-user-1', name: 'Linh', role: 'home' as const }]),
    { uid: 'demo-bot', name: 'Bot 1', role: 'away' },
    { uid: 'demo-user-2', name: inGame ? 'Marco' : me.name, role: 'spectator' },
  ];
  const playing = { ...s.fixture, status: 'playing', home_score: null, away_score: null };
  switch (o.state) {
    case 'pregame': return { fixture: { ...playing, status: 'scheduled' }, clubs, row: null, live: base, watchers };
    case 'kickoff': return { fixture: playing, clubs, row: null, live: { ...base, phase: 'first_half', home_ready: true, anchor_vt: 0, anchor_at: at(0), paused: true }, watchers };
    case 'paused': return { fixture: playing, clubs, row: null, live: { ...base, phase: 'first_half', home_ready: true, anchor_vt: 1200, anchor_at: at(0), paused: true, paused_by: 'home' }, watchers };
    case 'injury': { const { startingXI, bench } = s.row.home_sheet; return { fixture: playing, clubs, row: null, live: { ...base, phase: 'first_half', home_ready: true, anchor_vt: 1200, anchor_at: at(0), paused: true, injury: { side: 'home', id: startingXI[8], t: 1200, until: at(20_000), bench } }, watchers }; }
    case 'countdown': return { fixture: playing, clubs, row: null, live: { ...base, phase: 'first_half', home_ready: true, anchor_vt: 0, anchor_at: at(4000) }, watchers };
    case 'first': return { fixture: playing, clubs, row: null, live: { ...base, phase: 'first_half', home_ready: true, anchor_vt: 1200, anchor_at: at(0) }, watchers };
    case 'halftime': return { fixture: playing, clubs, row: null, live: { ...base, phase: 'halftime', home_ready: true, anchor_vt: 2800, anchor_at: at(0) }, watchers };
    case 'second': return { fixture: playing, clubs, row: null, live: { ...base, phase: 'second_half', home_ready: true, ht_changes: s.row.ht_changes ?? {}, anchor_vt: 3900, anchor_at: at(0) }, watchers };
    case 'fulltime': return { fixture: s.fixture, clubs, row: s.row, live: { ...base, phase: 'done', home_ready: true }, watchers };
    default: return { fixture: s.fixture, clubs, row: s.row, live: null, watchers };
  }
}

function Screen() {
  const userId = useRequireUser();
  const q = useSearchParams();
  const o = useMemo(() => readOpts(new URLSearchParams(q.toString())), [q]);
  const [staff, setStaff] = useState<boolean | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [pool, setPool] = useState<Footballer[] | null>(null);
  const [sample, setSample] = useState<Sample | null | undefined>(undefined);

  useEffect(() => {
    if (!userId) return;
    const sb = createClient();
    (async () => {
      const { data: prof } = await sb.from('profiles').select('display_name, manager_look, is_staff').eq('id', userId).maybeSingle();
      setStaff(!!prof?.is_staff);
      if (!prof?.is_staff) return;
      const { data: club } = await sb.from('clubs').select(CLUB_COLUMNS).eq('owner_id', userId).order('created_at', { ascending: false }).limit(1).maybeSingle();
      setMe({ id: userId, name: shortName(prof.display_name ?? 'Manager'), look: asLook(prof.manager_look), club: club as Club | null });
      const all: Footballer[] = [];
      for (let from = 0; ; from += 1000) {
        const { data } = await sb.from('footballers')
          .select('id, name, short_name, nation, roles, price_m, club, overall, position, form, season_stats, attrs')
          .order('price_m', { ascending: false }).order('id').range(from, from + 999);
        all.push(...((data ?? []) as Footballer[]));
        if (!data || data.length < 1000) break;
      }
      setPool(all);
    })();
  }, [userId]);

  // The match screens play a real stored match (one of yours) under sample states.
  const wantMatch = o.screen === 'match';
  useEffect(() => {
    if (!wantMatch || !staff || sample !== undefined) return;
    const sb = createClient();
    (async () => {
      const { data: rows } = await sb.from('matches').select('*, fixture_id').order('created_at', { ascending: false }).limit(20);
      const row = (rows ?? []).find((m) => replayable(m.engine_version, [m.home_sheet?.formation, m.away_sheet?.formation]));
      if (!row) return setSample(null);
      const { data: f } = await sb.from('fixtures').select(FIXTURE_COLUMNS).eq('id', row.fixture_id).maybeSingle();
      const { data: cs } = f ? await sb.from('clubs').select(CLUB_COLUMNS).in('id', [f.home_club_id, f.away_club_id]) : { data: null };
      const h = cs?.find((c) => c.id === f?.home_club_id), a = cs?.find((c) => c.id === f?.away_club_id);
      setSample(f && h && a ? { fixture: f as Fixture, clubs: [h as Club, a as Club], row: row as MatchRow } : null);
    })();
  }, [wantMatch, staff, sample]);

  const wantResult = o.screen === 'result';
  const room = useMemo(() => (me && pool && !wantMatch ? buildRoom(wantResult ? { ...o, screen: 'table', state: o.state === 'end' ? 'end' : 'mid' } : o, pool, me) : null), [o, pool, me, wantMatch, wantResult]);

  if (staff === false) return <Note text="Staff only" />;
  if (!me || !pool) return <Note text="Loading" />;
  if (wantMatch) {
    if (sample === undefined) return <Note text="Loading match" />;
    if (!sample) return <Note text="No played match to sample yet" />;
    const demo = matchDemo(o, sample, me);
    return <Viewer key={q.toString()} gameId="demo-game" fixtureId={sample.fixture.id} userId={me.id} demo={demo} />;
  }
  if (wantResult && room) {
    const mine = (f: Fixture) => room.clubs.some((c) => c.owner_id === me.id && (c.id === f.home_club_id || c.id === f.away_club_id));
    const played = room.fixtures.filter((f) => f.status === 'played');
    const f = o.state === 'end' ? played.find((x) => x.stage === 'final') ?? played[played.length - 1] : [...played].reverse().find(mine) ?? played[played.length - 1];
    const pair = [room.clubs.find((c) => c.id === f.home_club_id)!, room.clubs.find((c) => c.id === f.away_club_id)!] as [Club, Club];
    const looks = new Map([...room.managers].map(([id, m]) => [id, m.look]));
    return <Result key={q.toString()} gameId="demo-game" fixture={f} pair={pair} userId={me.id} onBack={() => {}} demo={{ game: room.game, clubs: room.clubs, fixtures: room.fixtures, looks }} />;
  }
  return room ? <GameRoom key={q.toString()} gameId="demo-game" userId={me.id} demo={room} /> : <Note text="Loading" />;
}

export default function ScreenView() {
  return (
    <main>
      <Suspense fallback={<Note text="Loading" />}>
        <Screen />
      </Suspense>
    </main>
  );
}
