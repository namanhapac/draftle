'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Icon, Sprite, Wordmark } from '@/components/ui';
import { SiteFooter } from '@/components/legal';

// Landing: a two-card draft face-off as the hook, then Start a draft or join with a code.
const FACEOFF = [
  { name: 'Mbappé', club: 'Real Madrid', pos: 'FWD', tag: 'FWD', ovr: 91, price: 60, img: '/portraits/kylian-mbappe-1998.png', shadow: '6px 6px 0 var(--ink)' },
  { name: 'Haaland', club: 'Manchester City', pos: 'FWD', tag: 'FWD', ovr: 91, price: 60, img: '/portraits/erling-haaland-2000.png', shadow: '-6px 6px 0 var(--ink)' },
];

export default function Landing() {
  const router = useRouter();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [code, setCode] = useState('');
  const [secs, setSecs] = useState(45);

  useEffect(() => {
    createClient().auth.getClaims().then(({ data }) => setSignedIn(!!data?.claims));
    const t = setInterval(() => setSecs((s) => (s <= 1 ? 45 : s - 1)), 1000);
    return () => clearInterval(t);
  }, []);

  function join(e: React.FormEvent) {
    e.preventDefault();
    router.push(`/join${code.trim() ? `?code=${encodeURIComponent(code.trim().toUpperCase())}` : ''}`);
  }

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header className="topbar">
        <Wordmark />
        {signedIn ? (
          <Link href="/games" className="btn small"><Icon name="list" size={12} /> My games</Link>
        ) : (
          <Link href="/login?mode=signin" className="btn small"><Icon name="user" size={12} /> Sign in</Link>
        )}
      </header>

      <main style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 32, padding: '12px 24px 48px' }}>
        <h1 className="px" style={{ fontSize: 'clamp(40px, 6vw, 64px)', margin: 0, textAlign: 'center', lineHeight: 1 }}>
          200M. <span style={{ color: 'var(--red)' }}>Who goes first?</span>
        </h1>

        <div className="hero-cards">
          {FACEOFF.map((p, i) => (
            <div key={p.name} style={{ display: 'contents' }}>
              {i === 1 && (
                <div className="hero-vs" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
                  <span className="px" style={{ fontSize: 72, color: 'var(--red)', lineHeight: 1, textShadow: '4px 4px 0 var(--ink)' }}>VS</span>
                  <span className="px" style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--ink)', color: 'var(--ground)', padding: '8px 12px', borderRadius: 4, fontSize: 26 }}>
                    <Icon name="clock" size={14} color="var(--red-l)" /> 0:{String(secs).padStart(2, '0')}
                  </span>
                </div>
              )}
              <Link href="/games/new" className="hero-card" style={{ boxShadow: p.shadow }} aria-label={`Start a draft and take ${p.name}`}>
                <div style={{ position: 'relative', height: 290, overflow: 'hidden' }}>
                  <Sprite src={p.img} w={312} h={390} style={{ position: 'absolute', left: 4, top: 0, width: 312, height: 390 }} />
                  <span className={`tag ${p.tag}`} style={{ position: 'absolute', left: 12, top: 12, fontSize: 11 }}>{p.pos}</span>
                  <span className="px" style={{ position: 'absolute', right: 12, top: 10, fontSize: 34, lineHeight: 1, background: 'var(--card)', padding: '2px 6px', border: '2px solid var(--ink)', borderRadius: 2 }}>{p.ovr}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 16px', borderTop: '3px solid var(--ink)' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span className="px" style={{ fontSize: 24, lineHeight: 1 }}>{p.name}</span>
                    <span className="muted" style={{ fontSize: 13 }}>{p.club}</span>
                  </div>
                  <span className="px" style={{ fontSize: 30, color: 'var(--red)' }}>{p.price}M</span>
                </div>
              </Link>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'stretch', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Link href="/games/new" className="btn primary large"><Icon name="play" size={16} /> Start a draft</Link>
          <form onSubmit={join} aria-label="Join with code" style={{ display: 'flex', border: '2px solid var(--ink)', borderRadius: 4, background: '#fff', overflow: 'hidden' }}>
            <label htmlFor="code" style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px 0 14px', fontWeight: 700 }}>
              <Icon name="hash" size={14} /> Code
            </label>
            <input
              id="code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="DRFT-7K2"
              autoComplete="off"
              style={{ border: 0, outline: 0, background: 'transparent', fontFamily: 'var(--px)', fontSize: 22, letterSpacing: '.08em', width: 150, color: 'var(--ink)' }}
            />
            <button type="submit" aria-label="Join" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 56, background: 'var(--ink)', color: 'var(--ground)', border: 0, cursor: 'pointer' }}>
              <Icon name="arrow" size={16} />
            </button>
          </form>
        </div>
      </main>

      <div className="stadium-strip" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={i} src="/sprites/stadium.png" alt="" />
        ))}
      </div>
      <SiteFooter />
    </div>
  );
}
