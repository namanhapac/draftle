'use client';
// Keep your club: puts the first match on the account, then on to the games.
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useRequireUser } from '@/lib/hooks/useUser';
import { step } from '@/lib/first/steps';
import { TO_GAMES, TopBar } from '@/components/shell';
import { Icon, Loader } from '@/components/ui';

function Keep() {
  const run = useSearchParams().get('run');
  const userId = useRequireUser(); // no account yet: asks for one and comes back here
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!userId) return;
    let gone = false;
    fetch('/api/first/keep', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ run }) })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (gone) return;
        if (!res.ok) return setErr(data?.error ?? 'The club could not be saved');
        step('kept');
        router.replace('/games');
      }, () => { if (!gone) setErr('The club could not be saved'); });
    return () => { gone = true; };
  }, [userId, run, router]);
  if (!err) return <Loader />;
  return (
    <div className="narrow stack">
      <div className="empty">{err}</div>
      <Link href="/games" className="btn primary full"><Icon name="arrow" /> My games</Link>
    </div>
  );
}

export default function KeepPage() {
  return <><TopBar back={TO_GAMES} /><main><Suspense fallback={<Loader />}><Keep /></Suspense></main></>;
}
