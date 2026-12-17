'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { ClubFields, emptyClub } from '@/components/ClubFields';

// Choose a mode + Game settings + Create your club (screen map steps 3 to 5).
export default function NewGame() {
  const userId = useRequireUser();
  const router = useRouter();
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'league' | 'tournament' | 'quick'>('league');
  const [players, setPlayers] = useState(4);
  const [budget, setBudget] = useState(200);
  const [squad, setSquad] = useState(18);
  const [club, setClub] = useState(emptyClub());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const { data, error } = await createClient().rpc('create_game', {
      p_name: name,
      p_mode: mode,
      p_club_name: club.name,
      p_club_short: club.short,
      p_primary_color: club.primary,
      p_secondary_color: club.secondary,
      p_home_ground: club.ground || null,
      p_min_players: players,
      p_budget_m: budget,
      p_squad_size: squad,
    });
    setBusy(false);
    if (error) setErr(error.message);
    else router.push(`/games/${data.id}`);
  }

  if (!userId) return <main className="muted">Loading…</main>;
  return (
    <main>
      <h1>Create game</h1>
      <form onSubmit={submit}>
        <div className="card">
          <label>Mode</label>
          <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="league">League</option>
            <option value="tournament">Tournament</option>
            <option value="quick">Quick game</option>
          </select>
          <label>Game name</label>
          <input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          <label>Players (minimum 4)</label>
          <input type="number" min={4} max={20} value={players} onChange={(e) => setPlayers(+e.target.value)} />
          <label>Budget (M)</label>
          <input type="number" min={50} max={2000} value={budget} onChange={(e) => setBudget(+e.target.value)} />
          <label>Squad size</label>
          <input type="number" min={11} max={30} value={squad} onChange={(e) => setSquad(+e.target.value)} />
          <p className="muted">Draft: snake, 45 seconds a pick.</p>
        </div>
        <ClubFields value={club} onChange={setClub} />
        <button disabled={busy}>Create game</button>
        {err && <p className="err">{err}</p>}
      </form>
    </main>
  );
}
