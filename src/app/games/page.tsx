'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';

interface Row {
  id: string;
  name: string;
  game_id: string;
  games: { id: string; name: string; mode: string; status: string; lobby_code: string };
}

// My games: every game this account is in, with its club there.
export default function MyGames() {
  const userId = useRequireUser();
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    if (!userId) return;
    createClient()
      .from('clubs')
      .select('id, name, game_id, games (id, name, mode, status, lobby_code)')
      .eq('owner_id', userId)
      .order('created_at', { ascending: false })
      .then(({ data }) => setRows((data as unknown as Row[]) ?? []));
  }, [userId]);

  return (
    <main>
      <h1>My games</h1>
      <div className="row">
        <Link className="btn" href="/games/new">Create game</Link>
        <Link className="btn" href="/join">Join game</Link>
      </div>
      {rows === null ? <p className="muted">Loading…</p> : rows.length === 0 ? <p className="muted">No games yet.</p> : (
        <table>
          <thead><tr><th>Game</th><th>Mode</th><th>Your club</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td><Link href={`/games/${r.game_id}`}>{r.games.name}</Link></td>
                <td>{r.games.mode}</td>
                <td>{r.name}</td>
                <td>{r.games.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </main>
  );
}
