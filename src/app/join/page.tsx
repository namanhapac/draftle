'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { ClubFields, emptyClub } from '@/components/ClubFields';

// Join game: lobby code (or invite link /join?code=DRFT-7K2), then create a club.
function JoinForm() {
  const params = useSearchParams();
  const userId = useRequireUser();
  const router = useRouter();
  const [code, setCode] = useState(params.get('code') ?? '');
  const [club, setClub] = useState(emptyClub('#d73a49'));
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    const { data, error } = await createClient().rpc('join_game', {
      p_lobby_code: code,
      p_club_name: club.name,
      p_club_short: club.short,
      p_primary_color: club.primary,
      p_secondary_color: club.secondary,
      p_home_ground: club.ground || null,
    });
    if (error) setErr(error.message);
    else router.push(`/games/${data.id}`);
  }

  if (!userId) return <main className="muted">Loading…</main>;
  return (
    <main>
      <h1>Join game</h1>
      <form onSubmit={submit}>
        <label>Lobby code</label>
        <input required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="DRFT-7K2" />
        <ClubFields value={club} onChange={setClub} />
        <button>Join</button>
        {err && <p className="err">{err}</p>}
      </form>
    </main>
  );
}

export default function JoinPage() {
  return (
    <Suspense>
      <JoinForm />
    </Suspense>
  );
}
