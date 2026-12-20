'use client';
import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import { useRequireUser } from '@/lib/hooks/useUser';
import { GameRoom } from './GameRoom';
import { Loader } from '@/components/ui';

const Loading = () => <Loader />;

function Room() {
  const { id } = useParams<{ id: string }>();
  const userId = useRequireUser();
  return userId ? <GameRoom gameId={id} userId={userId} /> : <Loading />;
}

export default function GamePage() {
  return (
    <main>
      <Suspense fallback={<Loading />}>
        <Room />
      </Suspense>
    </main>
  );
}
