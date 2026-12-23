'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Icon, Logo } from '@/components/ui';
import { Cards } from '@/components/first/Cards';
import { BUDGET, draftOf, OPENER, ROUNDS } from '@/lib/first/deal';
import { step } from '@/lib/first/steps';
import { newRun, newSeed, saveRun, useRun } from '@/lib/first/store';
import { CodeBox } from '@/components/CodeBox';
import { SiteFooter } from '@/components/legal';

// Landing: the page is the first pick. Three strikers, take one, and the draft is on.
export default function Landing() {
  const router = useRouter();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [code, setCode] = useState('');
  const run = useRun();
  // everyone's first cards are the same; someone who has played gets new ones
  const [again] = useState(newSeed);
  const seed = run?.result || (run && run.seed !== OPENER) ? again : OPENER;
  const { deals, most } = draftOf(seed, []);
  const [taken, setTaken] = useState<{ i: number; rival: number | null } | null>(null);

  useEffect(() => {
    createClient().auth.getClaims().then(({ data }) => {
      setSignedIn(!!data?.claims);
      if (data?.claims) router.replace('/games'); // signed in: home is /games
      else step('landed');
    });
    router.prefetch('/play');
    return () => setTaken(null); // back from the draft: the cards are on the table again
  }, [router]);

  function take(i: number) {
    if (taken) return;
    step('picked');
    setTaken({ i, rival: null });
    setTimeout(() => setTaken({ i, rival: draftOf(seed, [i]).his[0].i }), 420);
    setTimeout(() => { saveRun(newRun(seed, [i])); router.push('/play'); }, 1150);
  }

  function join(e: React.FormEvent) {
    e.preventDefault();
    // no code: the Join tab, where open lobbies are listed
    router.push(code ? `/join?code=DRFT-${code}` : '/games/new');
  }

  return (
    <div className="album-wrap">
      <div className="album-top">
        {signedIn ? (
          <Link href="/games" className="btn small"><Icon name="list" size={12} /> My games</Link>
        ) : (
          <Link href="/login?mode=signin" className="btn small"><Icon name="user" size={12} /> Sign in</Link>
        )}
      </div>

      <main className="album fd">
        <div className="album-pages fd-book">
          <section className="album-left">
            <div className="album-head">
              <span className="album-stamp">Season 26/27</span>
              <div className="album-mark"><Logo as="h1" /></div>
              <p className="px album-line">Draft the stars.<br />Beat your mates.</p>
            </div>
            <nav className="album-actions" aria-label="Join a friend's game">
              <form onSubmit={join} aria-label="Join with code" className="album-join">
                <CodeBox value={code} onChange={setCode} />
                <button type="submit" className="btn dark"><Icon name="arrow" size={14} /> Join</button>
              </form>
            </nav>
          </section>

          <section className="fd-right">
            <h2 className="px fd-ask">Pick your {ROUNDS[0].ask}</h2>
            <Cards cards={deals[0]} role={ROUNDS[0].role} most={Math.min(BUDGET, most)} taken={taken?.i ?? null} rival={taken?.rival ?? null} onTake={take} />
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
