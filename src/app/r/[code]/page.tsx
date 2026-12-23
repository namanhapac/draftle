// A shared first match: the result card, and a way to play your own.
import { Suspense } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { TopBar } from '@/components/shell';
import { Icon, Loader } from '@/components/ui';
import { ShareCard } from '@/components/first/ShareCard';
import { sharedCard } from '@/lib/first/shared';

export async function generateMetadata({ params }: PageProps<'/r/[code]'>): Promise<Metadata> {
  const card = await sharedCard((await params).code);
  if (!card) return {};
  const title = `${card.clubs[0].name} ${card.score[0]}-${card.score[1]} ${card.clubs[1].name}`;
  const description = 'Draft eleven, play the match. No account needed.';
  return { title: `${title} · DRAF-TLE`, description, openGraph: { title, description, siteName: 'DRAF-TLE' }, twitter: { card: 'summary_large_image' } };
}

async function Shared({ params }: { params: PageProps<'/r/[code]'>['params'] }) {
  const card = await sharedCard((await params).code);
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
