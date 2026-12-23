// A shared first match is a dare: draft from the same cards and play that team.
import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { TopBar } from '@/components/shell';
import { Icon, Loader } from '@/components/ui';
import { ShareCard } from '@/components/first/ShareCard';
import { DareStart } from '@/components/first/DareStart';
import { canDare, sharedRun } from '@/lib/first/shared';

export async function generateMetadata({ params }: PageProps<'/r/[code]'>): Promise<Metadata> {
  const card = (await sharedRun((await params).code))?.card;
  if (!card) return {};
  const title = `${card.clubs[0].name} ${card.score[0]}-${card.score[1]} ${card.clubs[1].name}`;
  const description = 'Same cards. Beat my team.';
  return { title: `${title} · DRAF-TLE`, description, openGraph: { title, description, siteName: 'DRAF-TLE' }, twitter: { card: 'summary_large_image' } };
}

async function Shared({ params }: { params: PageProps<'/r/[code]'>['params'] }) {
  const { code } = await params;
  const run = await sharedRun(code);
  if (run && canDare(run)) return <DareStart code={code} seed={run.seed} picks={run.picks} card={run.card} />;
  const card = run?.card; // the cards have changed since: only the result is left
  return (
    <div className={card ? 'fd-result' : 'fd-next'}>
      {card ? <ShareCard card={card} word="Full-time" /> : <div className="empty">That result is gone</div>}
      <div className="fd-next">
        <Link href="/" className="btn primary large full"><Icon name="play" size={16} /> Draft your own</Link>
      </div>
    </div>
  );
}

export default function SharedPage({ params }: PageProps<'/r/[code]'>) {
  return (
    <div className="album-wrap">
      <TopBar border={false} />
      <main className="album fd"><Suspense fallback={<Loader />}><Shared params={params} /></Suspense></main>
    </div>
  );
}
