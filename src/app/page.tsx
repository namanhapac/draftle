import { Suspense } from 'react';
import { Landing } from '@/components/first/Landing';
import { SiteFooter } from '@/components/legal';
import { Loader } from '@/components/ui';

// The footer is in the page's HTML from the start: Google's sign-in review reads what the game is and the policy links here.
export default function Home() {
  return (
    <div className="album-wrap">
      <Suspense fallback={<Loader />}><Landing /></Suspense>
      <SiteFooter about="DRAF-TLE is a multiplayer football draft game: draft real footballers with your friends and play the season." />
    </div>
  );
}
