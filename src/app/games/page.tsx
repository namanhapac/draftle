'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { TopBar } from '@/components/shell';
import { Crest, Icon, Sprite, type IconName } from '@/components/ui';

interface Game { id: string; name: string; mode: string; status: string; lobby_code: string; max_players: number; squad_size: number; pick_no: number; pick_deadline: string | null }
interface Club { id: string; name: string; game_id: string; owner_id: string; draft_position: number | null; primary_color: string; secondary_color: string }
interface Fixture { game_id: string; matchday: number; status: string; stage: string; winner_club_id: string | null }

const MODE: Record<string, [string, string]> = { league: ['League', 'var(--ink)'], tournament: ['Tournament', 'var(--pitch)'], quick: ['Quick game', 'var(--navy)'] };
const snake = (p: number, n: number) => (Math.floor(p / n) % 2 === 0 ? p % n : n - 1 - (p % n));

// My games: every game this account is in, with its club there and what to do next.
export default function MyGames() {
  const userId = useRequireUser();
  const [mine, setMine] = useState<(Club & { games: Game })[] | null>(null);
  const [clubs, setClubs] = useState<Club[]>([]);
  const [fixtures, setFixtures] = useState<Fixture[]>([]);
  const [name, setName] = useState('');

  useEffect(() => {
    if (!userId) return;
    const sb = createClient();
    (async () => {
      const [{ data: rows }, { data: prof }] = await Promise.all([
        sb.from('clubs')
          .select('id, name, game_id, owner_id, draft_position, primary_color, secondary_color, games (id, name, mode, status, lobby_code, max_players, squad_size, pick_no, pick_deadline)')
          .eq('owner_id', userId)
          .order('created_at', { ascending: false }),
        sb.from('profiles').select('display_name').eq('id', userId).maybeSingle(),
      ]);
      const list = (rows as unknown as (Club & { games: Game })[]) ?? [];
      setMine(list);
      setName(prof?.display_name ?? '');
      const ids = list.map((r) => r.game_id);
      if (!ids.length) return;
      const [c, f] = await Promise.all([
        sb.from('clubs').select('id, name, game_id, owner_id, draft_position, primary_color, secondary_color').in('game_id', ids),
        sb.from('fixtures').select('game_id, matchday, status, stage, winner_club_id').in('game_id', ids),
      ]);
      setClubs(c.data ?? []);
      setFixtures(f.data ?? []);
    })();
  }, [userId]);

  function status(r: Club & { games: Game }): { title: string; sub: string; hot?: boolean; cta: string; icon: IconName; primary: boolean } {
    const g = r.games;
    const inGame = clubs.filter((c) => c.game_id === g.id);
    const fx = fixtures.filter((f) => f.game_id === g.id);
    if (g.status === 'lobby') return { title: 'Lobby', sub: `${inGame.length || 1} / ${g.max_players} seats`, cta: 'Open lobby', icon: 'user', primary: false };
    if (g.status === 'drafting') {
      const onClock = inGame.find((c) => c.draft_position === snake(g.pick_no, inGame.length || 1));
      const mineNow = onClock?.id === r.id;
      return { title: 'Draft live', sub: mineNow ? 'Your pick' : `Pick ${g.pick_no + 1} of ${inGame.length * g.squad_size}`, hot: mineNow, cta: 'Open draft', icon: 'clock', primary: true };
    }
    if (g.status === 'finished') {
      const final = fx.find((f) => f.stage === 'final');
      const won = final ? final.winner_club_id === r.id : false;
      return { title: 'Finished', sub: won ? 'Champions' : 'Season over', cta: 'View', icon: 'trophy', primary: false };
    }
    const days = [...new Set(fx.map((f) => f.matchday))].sort((a, b) => a - b);
    const next = fx.filter((f) => f.status !== 'played').map((f) => f.matchday).sort((a, b) => a - b)[0];
    return { title: next ? `Matchday ${next} of ${days.length}` : 'Season', sub: `${fx.filter((f) => f.status === 'played').length} played`, cta: 'Set lineup', icon: 'shirt', primary: true };
  }

  return (
    <>
      <TopBar right={
        <Link href="/account" className="row" style={{ gap: 12, fontWeight: 700, textDecoration: 'none' }}>
          {name}
          <span style={{ width: 44, height: 44, border: '2px solid var(--ink)', borderRadius: 4, overflow: 'hidden', background: 'var(--card)' }}>
            <Sprite src="face-2.png" w={40} h={40} />
          </span>
        </Link>
      } />
      <main className="page" style={{ maxWidth: 1120, paddingTop: 48 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 24 }}>
          <h1 className="title" style={{ fontSize: 52 }}>My games</h1>
          <div className="row">
            <Link href="/join" className="btn"><Icon name="hash" size={14} /> Join game</Link>
            <Link href="/games/new" className="btn primary"><Icon name="plus" size={14} /> Create game</Link>
          </div>
        </div>

        {mine === null ? null : mine.length === 0 ? (
          <div className="empty stack" style={{ alignItems: 'center', gap: 16, padding: 48 }}>
            <Sprite src="trophy.png" w={70} h={80} />
            <Link href="/games/new" className="btn primary large"><Icon name="play" size={16} /> Start your first draft</Link>
          </div>
        ) : (
          <div className="panel shadow" style={{ overflow: 'hidden' }}>
            <table className="t">
              <thead><tr><th style={{ width: 76 }}>Club</th><th>Game</th><th>Mode</th><th>Status</th><th /></tr></thead>
              <tbody>
                {mine.map((r) => {
                  const s = status(r);
                  const [modeName, modeBg] = MODE[r.games.mode] ?? [r.games.mode, 'var(--ink)'];
                  return (
                    <tr key={r.id} style={{ background: r.games.status === 'finished' ? 'var(--ground)' : undefined }}>
                      <td><Crest primary={r.primary_color} secondary={r.secondary_color} size={48} /></td>
                      <td>
                        <Link href={`/games/${r.game_id}`} className="px" style={{ fontSize: 22, textDecoration: 'none', display: 'block' }}>{r.games.name}</Link>
                        <span className="muted">{r.name}</span>
                      </td>
                      <td><span className="tag" style={{ background: modeBg }}>{modeName}</span></td>
                      <td>
                        <div style={{ fontWeight: 700 }}>{s.title}</div>
                        <div style={{ fontSize: 13, color: s.hot ? 'var(--red)' : 'var(--ink-2)', fontWeight: s.hot ? 700 : 400 }}>{s.sub}</div>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <Link href={`/games/${r.game_id}`} className={`btn ${s.primary ? 'primary' : ''}`}><Icon name={s.icon} size={14} /> {s.cta}</Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </>
  );
}
