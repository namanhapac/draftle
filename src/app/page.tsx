'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Icon, Sprite, Wordmark } from '@/components/ui';
import { SiteFooter } from '@/components/legal';

// Landing: a playable three-round draft face-off. Each pick spends from a 200M
// budget, the pick clock auto-picks at zero, and the run ends on Start a draft.
type Player = { id: string; name: string; club: string; tag: 'GK' | 'DEF' | 'MID' | 'FWD'; ovr: number; price: number };

const BUDGET = 200;
const CLOCK = 15;
const ROUNDS: [Player, Player][] = [
  [
    { id: 'kylian-mbappe-1998', name: 'Mbappé', club: 'Real Madrid', tag: 'FWD', ovr: 91, price: 60 },
    { id: 'harry-kane-1993', name: 'Kane', club: 'Bayern Munich', tag: 'FWD', ovr: 90, price: 45 },
  ],
  [
    { id: 'erling-haaland-2000', name: 'Haaland', club: 'Manchester City', tag: 'FWD', ovr: 91, price: 60 },
    { id: 'lionel-messi-1987', name: 'Messi', club: 'Inter Miami', tag: 'MID', ovr: 89, price: 31 },
  ],
  [
    { id: 'virgil-van-dijk-1991', name: 'Van Dijk', club: 'Liverpool', tag: 'DEF', ovr: 88, price: 26 },
    { id: 'raphinha-1996', name: 'Raphinha', club: 'FC Barcelona', tag: 'FWD', ovr: 88, price: 34 },
  ],
];

export default function Landing() {
  const router = useRouter();
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [code, setCode] = useState('');
  const [round, setRound] = useState(0);
  const [picks, setPicks] = useState<Player[]>([]);
  const [chosen, setChosen] = useState<number | null>(null);
  const [secs, setSecs] = useState(CLOCK);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const done = round >= ROUNDS.length;
  const spent = picks.reduce((s, p) => s + p.price, 0);
  const left = BUDGET - spent;

  useEffect(() => {
    createClient().auth.getClaims().then(({ data }) => setSignedIn(!!data?.claims));
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, []);

  const pick = useCallback((i: number) => {
    if (chosen !== null || round >= ROUNDS.length) return;
    setChosen(i);
    setPicks((ps) => [...ps, ROUNDS[round][i]]);
    timer.current = setTimeout(() => {
      setChosen(null);
      setSecs(CLOCK);
      setRound((r) => r + 1);
    }, 900);
  }, [chosen, round]);

  // Pick clock: counts down while a pair is on screen, auto-picks the first card at zero.
  useEffect(() => {
    if (done || chosen !== null) return;
    const t = setTimeout(() => {
      if (secs <= 1) { setSecs(0); pick(0); } else setSecs(secs - 1);
    }, 1000);
    return () => clearTimeout(t);
  }, [secs, done, chosen, pick]);

  function replay() {
    setPicks([]);
    setRound(0);
    setChosen(null);
    setSecs(CLOCK);
  }

  function join(e: React.FormEvent) {
    e.preventDefault();
    router.push(`/join${code.trim() ? `?code=${encodeURIComponent(code.trim().toUpperCase())}` : ''}`);
  }

  const pair = ROUNDS[Math.min(round, ROUNDS.length - 1)];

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

      <main className="landing">
        <h1 className="px landing-title">
          200M. <span style={{ color: 'var(--red)' }}>Who goes first?</span>
        </h1>

        <div className="hud" aria-label="Budget and squad">
          <div className="budget">
            <span className="lbl">Budget</span>
            <div className="budget-bar" role="meter" aria-valuemin={0} aria-valuemax={BUDGET} aria-valuenow={left} aria-label="Budget left">
              <div style={{ width: `${(left / BUDGET) * 100}%` }} />
            </div>
            <span className="px budget-num">{left}M</span>
          </div>
          <div className="slots">
            {ROUNDS.map((_, i) => {
              const p = picks[i];
              return (
                <span key={i} className={`slot${p ? ' filled' : ''}`} title={p?.name}>
                  {p && <Sprite src={`/portraits/${p.id}-face.png`} w={36} h={36} alt={p.name} />}
                </span>
              );
            })}
          </div>
        </div>

        {done ? (
          <div className="squad-done">
            <div className="squad-row">
              {picks.map((p) => (
                <div key={p.id} className="mini-card">
                  <Sprite src={`/portraits/${p.id}-face.png`} w={64} h={64} alt="" />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="px" style={{ fontSize: 20, lineHeight: 1 }}>{p.name}</span>
                    <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <span className={`tag ${p.tag}`}>{p.tag}</span>
                      <span className="px" style={{ color: 'var(--red)', fontSize: 18 }}>{p.price}M</span>
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
              <Link href="/games/new" className="btn primary large pulse"><Icon name="play" size={16} /> Start a draft</Link>
              <button type="button" className="btn large" onClick={replay}><Icon name="back" size={16} /> Again</button>
            </div>
          </div>
        ) : (
          <div className="hero-cards" key={round}>
            {pair.map((p, i) => (
              <div key={p.id} style={{ display: 'contents' }}>
                {i === 1 && (
                  <div className="hero-vs">
                    <span className="px vs-word">VS</span>
                    <span className={`px clock${secs <= 5 ? ' low' : ''}`} aria-label={`${secs} seconds to pick`}>
                      <Icon name="clock" size={14} color="var(--red-l)" /> 0:{String(secs).padStart(2, '0')}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  className={`hero-card${chosen === i ? ' signed' : ''}${chosen !== null && chosen !== i ? ' passed' : ''}`}
                  style={{ boxShadow: i === 0 ? '6px 6px 0 var(--ink)' : '-6px 6px 0 var(--ink)' }}
                  onClick={() => pick(i)}
                  disabled={chosen !== null}
                  aria-label={`Sign ${p.name} for ${p.price}M`}
                >
                  <div className="hero-art">
                    <Sprite src={`/portraits/${p.id}.png`} w={312} h={390} style={{ position: 'absolute', left: 0, top: 12, width: '100%', height: 'auto' }} />
                    <span className={`tag ${p.tag}`} style={{ position: 'absolute', left: 10, top: 10, fontSize: 11 }}>{p.tag}</span>
                    <span className="px hero-ovr">{p.ovr}</span>
                    {chosen === i && <span className="px stamp">Signed</span>}
                  </div>
                  <div className="hero-foot">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <span className="px hero-name">{p.name}</span>
                      <span className="muted hero-club">{p.club}</span>
                    </div>
                    <span className="px hero-price">{p.price}M</span>
                  </div>
                </button>
              </div>
            ))}
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'stretch', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          {!done && <Link href="/games/new" className="btn primary large"><Icon name="play" size={16} /> Start a draft</Link>}
          <form onSubmit={join} aria-label="Join with code" className="code-form">
            <label htmlFor="code"><Icon name="hash" size={14} /> Code</label>
            <input
              id="code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="DRFT-7K2"
              autoComplete="off"
            />
            <button type="submit" aria-label="Join">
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
