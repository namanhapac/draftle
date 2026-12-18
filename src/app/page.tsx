'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Icon, Wordmark } from '@/components/ui';
import { SiteFooter } from '@/components/legal';
import { LiveScene, type SceneConfig } from '@/components/LiveScene';

// Landing: a full-screen living pixel scene with the actions in a side rail.
const HERO: SceneConfig = {
  src: '/scene/hero.png',
  mask: '/scene/hero-mask.png',
  width: 320,
  height: 180,
  hair: [
    { rect: [104, 14, 34, 22], amp: 2 },
    { rect: [225, 64, 28, 14], amp: 1 },
  ],
  crowd: [[0, 40, 100, 90], [140, 40, 90, 50], [250, 40, 70, 90]],
  lights: [[60, 0, 50, 26], [200, 0, 50, 26], [0, 0, 32, 12], [278, 0, 42, 12]],
  debris: [{ x: 92, y: 150, dir: -1 }, { x: 128, y: 146, dir: 1 }, { x: 250, y: 150, dir: 1 }],
  streakRows: [10, 150],
  ink: '#22201C',
  palette: ['#F6EEDC', '#FFF1C2', '#E9A426', '#F5C95A'],
};

export default function Landing() {
  const router = useRouter();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [code, setCode] = useState('');

  useEffect(() => {
    createClient().auth.getClaims().then(({ data }) => setSignedIn(!!data?.claims));
  }, []);

  function join(e: React.FormEvent) {
    e.preventDefault();
    router.push(`/join${code.trim() ? `?code=${encodeURIComponent(code.trim().toUpperCase())}` : ''}`);
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <section className="wall">
        <LiveScene scene={HERO} className="wall-art" />
        <div className="wall-top">
          <span className="wall-mark"><Wordmark /></span>
        </div>
        <nav className="wall-rail" aria-label="Get started">
          <h1 className="px wall-title">200M.<br /><span>Who goes first?</span></h1>
          <Link href="/games/new" className="btn primary large full"><Icon name="play" size={16} /> New game</Link>
          <form onSubmit={join} aria-label="Join with code" className="code-form">
            <label htmlFor="code"><Icon name="hash" size={14} /> Code</label>
            <input id="code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="DRFT-7K2" autoComplete="off" />
            <button type="submit" aria-label="Join"><Icon name="arrow" size={16} /></button>
          </form>
          {signedIn ? (
            <Link href="/games" className="btn large full"><Icon name="list" size={16} /> My games</Link>
          ) : (
            <Link href="/login?mode=signin" className="btn large full"><Icon name="user" size={16} /> Sign in</Link>
          )}
        </nav>
      </section>
      <SiteFooter />
    </div>
  );
}
