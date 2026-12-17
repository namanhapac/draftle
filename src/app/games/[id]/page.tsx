'use client';
import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import { useRequireUser } from '@/lib/hooks/useUser';
import { GameRoom } from './GameRoom';

function Room() {
  const { id } = useParams<{ id: string }>();
  const userId = useRequireUser();
  return userId ? <GameRoom gameId={id} userId={userId} /> : <p className="muted">Loading…</p>;
}

export default function GamePage() {
  return (
    <main>
      <Suspense fallback={<p className="muted">Loading…</p>}>
        <Room />
      </Suspense>
    </main>
  );
}
