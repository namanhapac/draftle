'use client';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import Link from 'next/link';
import { Steps, TopBar } from '@/components/shell';
import { Icon } from '@/components/ui';

const TEAMS = ['Barcelona', 'Real Madrid', 'Arsenal', 'Liverpool', 'Man City', 'Man United', 'Bayern München', 'PSG', 'Juventus', 'Inter'];

const BUST = ['....####....', '...######...', '...######...', '...######...', '...######...', '....####....', '.....##.....', '.....##.....', '..########..', '.##########.', '############', '############', '############', '############'];

/** Sticker 00: the empty slot the new manager fills. */
function YouSticker() {
  return (
    <div className="stk you-stk" aria-hidden="true">
      <div className="stk-art you-art">
        <svg viewBox="0 0 12 14" shapeRendering="crispEdges" fill="var(--ground-3)" className="you-bust">
          {BUST.flatMap((row, y) => [...row].map((c, x) => (c === '#' ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} /> : null)))}
        </svg>
        <span className="stk-num">00</span>
        <span className="you-q px">?</span>
      </div>
      <div className="stk-cap"><span className="px">You</span><span className="mono">£400M</span></div>
    </div>
  );
}

// Sign in / Create account. Asked only when someone starts or joins a game.
function LoginForm() {
  const params = useSearchParams();
  const next = params.get('next')?.startsWith('/') ? params.get('next')! : '/games';
  const router = useRouter();
  const linkFailed = params.get('error') === 'auth';
  const [mode, setMode] = useState<'signin' | 'signup'>(params.get('mode') === 'signin' || linkFailed ? 'signin' : 'signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [team, setTeam] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  // An email link opened in a different browser can't finish the sign-in, but the
  // email is confirmed by then, so signing in with the password works.
  const [err, setErr] = useState<string | null>(
    linkFailed ? 'That link could not sign you in here, but your email is confirmed. Sign in with your password.' : null,
  );
  const supabase = createClient();
  // already signed in (e.g. sent here by a hiccup, or by an old link): carry on
  useEffect(() => {
    createClient().auth.getSession().then(({ data }) => { if (data.session) router.replace(next); });
  }, [router, next]);
  const callback = () => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    if (mode === 'signup') {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: callback(), data: { favorite_team: team || null } },
      });
      if (error) setErr(error.message);
      else if (data.session) router.replace(next);
      else setSent(true);
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setErr(error.message === 'Email not confirmed' ? 'Confirm your email first: the link is in your inbox.' : error.message);
      else router.replace(next);
    }
    setBusy(false);
  }

  async function google() {
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callback() } });
    if (error) setErr(error.message);
  }

  async function forgot() {
    if (!email) return setErr('Type your email first.');
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/callback?next=/account/password` });
    setErr(error ? error.message : null);
    if (!error) setSent(true);
  }

  const tabs = (
    <div role="tablist" className="auth-tabs">
      {(['signin', 'signup'] as const).map((m) => (
        <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setErr(null); setSent(false); }}>
          {m === 'signin' ? 'Sign in' : 'Create account'}
        </button>
      ))}
    </div>
  );

  return (
    <div className="album-wrap">
      <TopBar border={false} right={<Link href="/" className="btn small"><Icon name="x" size={12} /> Close</Link>} />
      <main className="album auth">
        <div className="album-pages">
          <section className="album-left auth-left">
            <span className="album-stamp">Season 26/27</span>
            <div className="auth-slot"><YouSticker /></div>
            <p className="px auth-line">Football&apos;s next<br /><span>Special One...?</span></p>
          </section>

          <section className="album-right auth-right">
            <div className="auth-form">
              {mode === 'signup' && <Steps at={0} />}
              <h1 className={`px auth-title${mode === 'signup' ? ' long' : ''}`}>{mode === 'signup' ? 'Create account' : 'Sign in'}</h1>
              {tabs}
              {sent ? (
                <div className="panel shadow pad stack">
                  <div className="row"><Icon name="mail" size={20} /><strong>Check your inbox</strong></div>
                  <p style={{ margin: 0 }}>We sent a link to <strong>{email}</strong>. Open it on this device to carry on.</p>
                  <button className="btn small" onClick={() => setSent(false)}><Icon name="back" size={12} /> Use another email</button>
                </div>
              ) : (
                <>
                  <button type="button" className="btn full auth-google" onClick={google}><Icon name="mail" size={14} /> Continue with Google</button>
                  <div className="auth-or"><span /><span className="lbl">or</span><span /></div>
                  <form onSubmit={submit} className="stack" style={{ gap: 16 }}>
                    <div className="field">
                      <label htmlFor="email">Email</label>
                      <div className="input"><Icon name="mail" size={14} color="var(--ink-2)" /><input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
                    </div>
                    <div className="field">
                      <label htmlFor="pw">Password</label>
                      <div className="input"><Icon name="lock" size={14} color="var(--ink-2)" /><input id="pw" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} /></div>
                    </div>
                    {mode === 'signin' && (
                      <button type="button" onClick={forgot} style={{ alignSelf: 'flex-end', background: 'none', border: 0, fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', padding: 0, marginTop: -4 }}>Forgot password</button>
                    )}
                    {mode === 'signup' && (
                      <div className="field">
                        <span className="lbl">Favourite team</span>
                        <div className="row" style={{ gap: 8 }}>
                          {TEAMS.map((t) => (
                            <button key={t} type="button" aria-pressed={team === t} onClick={() => setTeam(team === t ? '' : t)} className="btn small" style={team === t ? { background: 'var(--ink)', color: 'var(--ground)' } : undefined}>{t}</button>
                          ))}
                        </div>
                      </div>
                    )}
                    <button type="submit" className="btn primary full large" disabled={busy}>
                      {mode === 'signup' ? 'Create account' : 'Sign in'} <Icon name="arrow" size={16} />
                    </button>
                    {err && <p className="err" role="alert" style={{ margin: 0 }}>{err}</p>}
                  </form>
                </>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
