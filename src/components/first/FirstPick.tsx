'use client';
// The first three cards of a draft: taking one starts it.
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { draftOf, ROUNDS } from '@/lib/first/deal';
import { step } from '@/lib/first/steps';
import { newRun, saveRun, type Run } from '@/lib/first/store';
import { Cards } from './Cards';

export function FirstPick({ seed, dare, daily }: { seed: number; dare?: Run['dare']; daily?: string }) {
  const router = useRouter();
  const { deals, most } = draftOf(seed, []);
  const [taken, setTaken] = useState<{ i: number; rival: number | null } | null>(null);
  useEffect(() => {
    router.prefetch('/play');
    return () => setTaken(null); // back from the draft: the cards are on the table again
  }, [router]);
  function take(i: number) {
    if (taken) return;
    step('picked');
    setTaken({ i, rival: null });
    setTimeout(() => setTaken({ i, rival: draftOf(seed, [i], dare?.picks).his[0].i }), 420);
    setTimeout(() => { saveRun({ ...newRun(seed, [i], dare), daily }); router.push('/play'); }, 1150);
  }
  return <Cards cards={deals[0]} role={ROUNDS[0].role} most={most} taken={taken?.i ?? null} rival={taken?.rival ?? null} rivalTag={dare ? 'They took' : undefined} onTake={take} />;
}
