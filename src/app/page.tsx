'use client';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Icon, Sprite } from '@/components/ui';
import { SiteFooter } from '@/components/legal';

// Landing: an open sticker album. Left page holds the logo and the ways in,
// right page holds the stickers, with slot 9 filling from the pack on a loop.
const STICKERS = [
  { id: 'yamal', name: 'Yamal', price: 64, rot: -2 },
  { id: 'mbappe', name: 'Mbappé', price: 71, rot: 1.5 },
  { id: 'haaland', name: 'Haaland', price: 68, rot: -1 },
  { id: 'messi', name: 'Messi', price: 38, rot: 2 },
  { id: 'bellingham', name: 'Bellingham', price: 59, rot: -1.5 },
  { id: 'kane', name: 'Kane', price: 52, rot: 1 },
  { id: 'vandijk', name: 'Van Dijk', price: 33, rot: -2.5 },
  { id: 'debruyne', name: 'De Bruyne', price: 30, rot: 1.5 },
];
const PULLS = [STICKERS[0], STICKERS[2], STICKERS[3]];

function Sticker({ s, num, rot }: { s: (typeof STICKERS)[number]; num: number; rot: number }) {
  return (
    <div className="stk" style={{ transform: `rotate(${rot}deg)` }}>
      <div className="stk-art">
        <Sprite src={`/album/${s.id}.png`} w={104} h={130} alt={s.name} />
        <span className="stk-num">{String(num).padStart(2, '0')}</span>
      </div>
      <div className="stk-cap">
        <span className="px">{s.name}</span>
        <span className="mono">{s.price}M</span>
      </div>
    </div>
  );
}

function Pack() {
  return (
    <div className="pack" aria-hidden="true">
      <div className="pack-foil">
        <Sprite src="logo.png" w={60} h={60} />
        <span className="px">DRAFTLE</span>
        <span className="pack-x">x5</span>
      </div>
    </div>
  );
}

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
    <div className="album-wrap">
      <div className="album-top">
        {signedIn ? (
          <Link href="/games" className="btn small"><Icon name="list" size={12} /> My games</Link>
        ) : (
          <Link href="/login?mode=signin" className="btn small"><Icon name="user" size={12} /> Sign in</Link>
        )}
      </div>

      <main className="album">
        <div className="album-pages">
          <section className="album-left">
            <div className="album-head">
              <span className="album-stamp">Season 26/27</span>
              <h1 className="album-mark">
                <Sprite src="logo.png" w={120} h={120} />
                <span className="px">DRAFTLE</span>
              </h1>
              <p className="px album-line">Draft the stars. Fill the album. Beat your mates.</p>
            </div>
            <nav className="album-actions" aria-label="Get started">
              <Link href="/games/new" className="btn primary large full"><Icon name="plus" size={16} /> New game</Link>
              <form onSubmit={join} aria-label="Join with code" className="album-join">
                <label htmlFor="code" className="sr-only">Game code</label>
                <input id="code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="DRFT-7K2" autoComplete="off" />
                <button type="submit" className="btn dark"><Icon name="arrow" size={14} /> Join</button>
              </form>
            </nav>
            <Pack />
          </section>

          <section className="album-right" aria-label="Sticker album">
            <div className="album-grid">
              {STICKERS.map((s, i) => (
                <div className="slot" key={s.id}>
                  <span className="slot-num px">{String(i + 1).padStart(2, '0')}</span>
                  <Sticker s={s} num={i + 1} rot={s.rot} />
                </div>
              ))}
              <div className="slot">
                <span className="slot-num px">09</span>
                {PULLS.map((s, j) => (
                  <div key={s.id} className={`slap${j === 0 ? ' s0' : ''}`} style={{ animationDelay: `${j * 3}s` }}>
                    <Sticker s={s} num={9} rot={1} />
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
