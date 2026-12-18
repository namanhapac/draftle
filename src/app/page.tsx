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
  frames: ['/scene/hero-0.png', '/scene/hero-1.png', '/scene/hero-2.png'],
  boil: 2,
  mask: '/scene/hero-mask.png',
  width: 400,
  height: 225,
  hair: [
    { rect: [80, 4, 56, 28], amp: 2 },
    { rect: [292, 42, 54, 22], amp: 1 },
  ],
  crowd: [[150, 20, 60, 90], [210, 15, 80, 60]],
  lights: [],
  debris: [{ x: 70, y: 200, dir: -1 }, { x: 112, y: 192, dir: -1 }, { x: 300, y: 205, dir: 1 }],
  streakRows: [6, 200],
  ink: '#22201C',
  palette: ['#F6EEDC', '#22201C', '#C42E24', '#E9A426'],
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
