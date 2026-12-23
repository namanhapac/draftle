'use client';
// A friend's dare: their result, and the first pick from the same cards.
import { useEffect } from 'react';
import { Crest } from '@/components/ui';
import { FirstPick } from './FirstPick';
import type { ResultCard } from '@/lib/first/card';
import { ROUNDS } from '@/lib/first/deal';
import { step } from '@/lib/first/steps';

export function DareStart({ code, seed, picks, card }: { code: string; seed: number; picks: number[]; card: ResultCard }) {
  const [club, them] = card.clubs;
  useEffect(() => step('dared'), []);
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
        <FirstPick seed={seed} dare={{ code, club, picks }} />
      </section>
    </div>
  );
}
