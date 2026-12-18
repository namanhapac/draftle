'use client';
import { Suspense } from 'react';
import { useParams } from 'next/navigation';
import { useRequireUser } from '@/lib/hooks/useUser';
import { Viewer } from './Viewer';

const Loading = () => <div className="page"><span className="lbl">Loading</span></div>;

function Match() {
  const { id, fixtureId } = useParams<{ id: string; fixtureId: string }>();
  const userId = useRequireUser();
  return userId ? <Viewer gameId={id} fixtureId={fixtureId} userId={userId} /> : <Loading />;
}

export default function MatchPage() {
  return (
    <main>
      <Suspense fallback={<Loading />}>
        <Match />
      </Suspense>
    </main>
  );
}
