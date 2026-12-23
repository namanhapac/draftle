'use client';
// A friend's dare: their result, and the first pick from the same cards.
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Crest } from '@/components/ui';
import { Cards } from './Cards';
import type { ResultCard } from '@/lib/first/card';
import { draftOf, ROUNDS } from '@/lib/first/deal';
import { step } from '@/lib/first/steps';
import { newRun, saveRun } from '@/lib/first/store';

export function DareStart({ code, seed, picks, card }: { code: string; seed: number; picks: number[]; card: ResultCard }) {
  const router = useRouter();
  const { deals, most } = draftOf(seed, []);
  const [taken, setTaken] = useState<{ i: number; rival: number | null } | null>(null);
  const [club, them] = card.clubs;
  useEffect(() => {
    step('dared');
    router.prefetch('/play');
    return () => setTaken(null); // back from the draft: the cards are on the table again
  }, [router]);

  function take(i: number) {
    if (taken) return;
    step('picked');
    setTaken({ i, rival: null });
    setTimeout(() => setTaken({ i, rival: picks[0] }), 420);
    setTimeout(() => { saveRun(newRun(seed, [i], { code, club, picks })); router.push('/play'); }, 1150);
  }

  return (
    <div className="album-pages fd-book">
      <section className="album-left fd-dare">
        <span className="album-stamp">Same cards</span>
        <Crest primary={club.primary} secondary={club.secondary} look={club.look} size={112} />
        <h1 className="px">Beat {club.name}</h1>
        <p className="px">{club.name} {card.score[0]}-{card.score[1]} {them.name}</p>
      </section>
      <section className="fd-right">
        <h2 className="px fd-ask">Pick your {ROUNDS[0].ask}</h2>
        <Cards cards={deals[0]} role={ROUNDS[0].role} most={most} taken={taken?.i ?? null} rival={taken?.rival ?? null} rivalTag="They took" onTake={take} />
      </section>
    </div>
  );
}
