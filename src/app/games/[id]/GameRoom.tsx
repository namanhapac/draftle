'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { Lineup, type SquadPlayer } from './Lineup';

// Lobby, draft room and season in one bare-bones page. Realtime pushes every
// pick and status change to everyone in the game. Placeholder UI only.

interface Game { id: string; name: string; mode: string; status: string; host_id: string; lobby_code: string; min_players: number; squad_size: number; pick_no: number; pick_deadline: string | null; budget_m: number }
interface Club { id: string; name: string; short_code: string; owner_id: string; draft_position: number | null; budget_left_m: number; primary_color: string; formation: string; starting_xi: string[]; bench: string[]; mentality: string; tactics: Record<string, string> | null }
interface Pick { id: number; club_id: string; footballer_id: string; pick_no: number; price_m: number; auto: boolean }
interface Footballer { id: string; name: string; roles: string[]; price_m: number; club: string | null; overall: number | null; position: string | null }
interface Fixture { id: string; matchday: number; home_club_id: string; away_club_id: string; status: string; home_score: number | null; away_score: number | null; stage: string; group_label: string | null; home_pens: number | null; away_pens: number | null; winner_club_id: string | null }

const snake = (p: number, n: number) => (Math.floor(p / n) % 2 === 0 ? p % n : n - 1 - (p % n));

export function GameRoom({ gameId, userId }: { gameId: string; userId: string }) {
  const supabase = useMemo(() => createClient(), []);
  const [game, setGame] = useState<Game | null>(null);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [picks, setPicks] = useState<Pick[]>([]);
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [pool, setPool] = useState<Footballer[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [filter, setFilter] = useState('');
  const [squad, setSquad] = useState<SquadPlayer[]>([]);

  const load = useCallback(async () => {
    const [g, c, p, f] = await Promise.all([
      supabase.from('games').select('*').eq('id', gameId).maybeSingle(),
      supabase.from('clubs').select('id, name, short_code, owner_id, draft_position, budget_left_m, primary_color, formation, starting_xi, bench, mentality, tactics').eq('game_id', gameId),
      supabase.from('draft_picks').select('id, club_id, footballer_id, pick_no, price_m, auto').eq('game_id', gameId).order('pick_no'),
      supabase.from('fixtures').select('id, matchday, home_club_id, away_club_id, status, home_score, away_score, stage, group_label, home_pens, away_pens, winner_club_id').eq('game_id', gameId).order('matchday'),
    ]);
    if (g.error || !g.data) return setErr('Game not found, or you are not in it.');
    setGame(g.data);
    setClubs(c.data ?? []);
    setPicks(p.data ?? []);
    setFixtures(f.data ?? []);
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
          .select('id, name, roles, price_m, club, overall, position')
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
      .subscribe();
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => {
      supabase.removeChannel(ch);
      clearInterval(t);
    };
  }, [supabase, gameId, load]);

  const clubById = useMemo(() => new Map(clubs.map((c) => [c.id, c])), [clubs]);
  const nameOf = useMemo(() => new Map(pool.map((f) => [f.id, f.name])), [pool]);
  const taken = useMemo(() => new Set(picks.map((p) => p.footballer_id)), [picks]);
  const onClock = game && game.status === 'drafting' ? clubs.find((c) => c.draft_position === snake(game.pick_no, clubs.length)) : undefined;
  const secondsLeft = game?.pick_deadline ? Math.max(0, Math.ceil((new Date(game.pick_deadline).getTime() - now) / 1000)) : null;

  const myClub = clubs.find((c) => c.owner_id === userId);
  const myPickIds = useMemo(
    () => picks.filter((p) => p.club_id === myClub?.id).map((p) => p.footballer_id).sort().join(','),
    [picks, myClub?.id],
  );
  useEffect(() => {
    if (game?.status !== 'in_season' || !myPickIds) return;
    supabase
      .from('footballers')
      .select('id, name, short_name, nation, roles, attrs, overall')
      .in('id', myPickIds.split(','))
      .then(({ data }) => setSquad(data ?? []));
  }, [supabase, game?.status, myPickIds]);

  // when the clock runs out, any manager's page asks the server to auto pick
  useEffect(() => {
    if (game?.status === 'drafting' && secondsLeft === 0) {
      supabase.rpc('auto_pick', { p_game_id: gameId }).then(({ error }) => error && !/not run out/.test(error.message) && setErr(error.message));
    }
  }, [secondsLeft, game?.status, supabase, gameId]);

  async function call(fn: string, args: Record<string, unknown>) {
    setErr(null);
    const { error } = await supabase.rpc(fn, args);
    if (error) setErr(error.message);
  }

  async function play(fixtureId: string) {
    setErr(null);
    const res = await fetch(`/api/fixtures/${fixtureId}/play`, { method: 'POST' });
    if (!res.ok) setErr((await res.json()).error);
    load();
  }

  if (err && !game) return <p className="err">{err}</p>;
  if (!game) return <p className="muted">Loading…</p>;

  const tableFor = (members: Club[], group: string | null) =>
    members
      .map((c) => {
        const row = { club: c, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0 };
        for (const f of fixtures) {
          if (f.status !== 'played' || (f.stage !== 'league' && f.stage !== 'group') || f.group_label !== group) continue;
          if (f.home_club_id !== c.id && f.away_club_id !== c.id) continue;
          const home = f.home_club_id === c.id;
          const gf = (home ? f.home_score : f.away_score) ?? 0;
          const ga = (home ? f.away_score : f.home_score) ?? 0;
          row.p++; row.gf += gf; row.ga += ga;
          if (gf > ga) { row.w++; row.pts += 3; } else if (gf === ga) { row.d++; row.pts += 1; } else row.l++;
        }
        return row;
      })
      .sort((a, b) => b.pts - a.pts || b.gf - b.ga - (a.gf - a.ga) || b.gf - a.gf || (a.club.draft_position ?? 0) - (b.club.draft_position ?? 0));
  const groupLabels = [...new Set(fixtures.filter((f) => f.stage === 'group').map((f) => f.group_label as string))].sort();
  const tables = groupLabels.length
    ? groupLabels.map((g) => ({
        title: `Group ${g}`,
        rows: tableFor(clubs.filter((c) => fixtures.some((f) => f.group_label === g && (f.home_club_id === c.id || f.away_club_id === c.id))), g),
      }))
    : [{ title: 'Table', rows: tableFor(clubs, null) }];
  const final = fixtures.find((f) => f.stage === 'final' && f.status === 'played');
  const champion = game.status === 'finished' ? (final ? clubById.get(final.winner_club_id ?? '') : tables[0].rows[0]?.club) : undefined;
  const stageLabel = (f: Fixture) =>
    f.stage === 'final' ? 'Final' : f.stage === 'semi' ? 'Semi-final' : f.stage === 'group' ? `Group ${f.group_label} · MD${f.matchday}` : `MD${f.matchday}`;
  const scoreLabel = (f: Fixture) =>
    f.status !== 'played' ? 'v' : `${f.home_score} - ${f.away_score}${f.home_pens != null ? ` (${f.home_pens}-${f.away_pens} pens)` : ''}`;
  const nextMatchday = fixtures.find((f) => f.status !== 'played')?.matchday;

  return (
    <>
      <h1>{game.name}</h1>
      <p className="muted">{game.mode} · {game.status} · lobby code <strong>{game.lobby_code}</strong></p>
      {err && <p className="err">{err}</p>}

      {game.status === 'lobby' && (
        <div className="card">
          <h2>Lobby</h2>
          <p>Share the code <strong>{game.lobby_code}</strong> or the link <code>/join?code={game.lobby_code}</code></p>
          <ul>{clubs.map((c) => <li key={c.id}>{c.name} ({c.short_code}){c.owner_id === game.host_id ? ' · host' : ''}</li>)}</ul>
          <p className="muted">{clubs.length} of at least {game.min_players} managers</p>
          {game.host_id === userId && (
            <button disabled={clubs.length < game.min_players} onClick={() => call('start_draft', { p_game_id: gameId })}>Start draft</button>
          )}
        </div>
      )}

      {game.status === 'drafting' && (
        <div className="card">
          <h2>Draft · pick {game.pick_no + 1} of {clubs.length * game.squad_size}</h2>
          <p>On the clock: <strong>{onClock?.name}</strong> · {secondsLeft}s {onClock?.owner_id === userId && '· your pick!'}</p>
          <input placeholder="Search players" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <table>
            <thead><tr><th>Player</th><th>Club</th><th>Pos</th><th>OVR</th><th>Price</th><th /></tr></thead>
            <tbody>
              {pool
                .filter((f) => !taken.has(f.id) && `${f.name} ${f.club ?? ''} ${f.position ?? ''}`.toLowerCase().includes(filter.toLowerCase()))
                .slice(0, 40)
                .map((f) => (
                  <tr key={f.id}>
                    <td>{f.name}</td><td>{f.club}</td><td>{f.roles.join('/')}</td><td>{f.overall}</td><td>{f.price_m}M</td>
                    <td>{onClock?.owner_id === userId && <button onClick={() => call('make_pick', { p_game_id: gameId, p_footballer_id: f.id })}>Pick</button>}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      {game.status !== 'lobby' && (
        <div className="card">
          <h2>Squads</h2>
          {[...clubs].sort((a, b) => (a.draft_position ?? 0) - (b.draft_position ?? 0)).map((c) => (
            <details key={c.id}>
              <summary>{c.name} · {picks.filter((p) => p.club_id === c.id).length}/{game.squad_size} · {c.budget_left_m}M left</summary>
              <ul>{picks.filter((p) => p.club_id === c.id).map((p) => <li key={p.id}>{nameOf.get(p.footballer_id) ?? p.footballer_id} ({p.price_m}M){p.auto ? ' · auto' : ''}</li>)}</ul>
            </details>
          ))}
        </div>
      )}

      {fixtures.length > 0 && (
        <>
          {champion && (
            <div className="card">
              <h2>Champions: {champion.name}</h2>
            </div>
          )}
          {game.status === 'in_season' && myClub && squad.length >= 11 && (
            <Lineup key={`${myClub.id}:${squad.length}`} club={myClub} squad={squad} onSaved={load} />
          )}
          {tables.map((t) => (
            <div className="card" key={t.title}>
              <h2>{t.title}</h2>
              <table>
                <thead><tr><th>Club</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>Pts</th></tr></thead>
                <tbody>{t.rows.map((r) => <tr key={r.club.id}><td>{r.club.name}</td><td>{r.p}</td><td>{r.w}</td><td>{r.d}</td><td>{r.l}</td><td>{r.gf - r.ga}</td><td>{r.pts}</td></tr>)}</tbody>
              </table>
            </div>
          ))}
          <div className="card">
            <h2>Fixtures</h2>
            <table>
              <tbody>
                {fixtures.map((f) => (
                  <tr key={f.id}>
                    <td>{stageLabel(f)}</td>
                    <td>{clubById.get(f.home_club_id)?.name}</td>
                    <td>{scoreLabel(f)}</td>
                    <td>{clubById.get(f.away_club_id)?.name}</td>
                    <td>{f.status === 'scheduled' && f.matchday === nextMatchday && <button onClick={() => play(f.id)}>Play</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
