'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { Steps, TopBar } from '@/components/shell';
import { Icon } from '@/components/ui';
import { ShareCard } from '@/components/first/ShareCard';
import { useRun } from '@/lib/first/store';
import { startGoogle } from '@/lib/google';
import { tidyCode } from '@/components/CodeBox';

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
  // keeping the club from a first match: the page is about that club
  const keep = next.startsWith('/keep');
  const run = useRun();
  const club = keep ? run?.result?.card.clubs[0] ?? null : null;
  const router = useRouter();
  const linkFailed = params.get('error') === 'auth';
  const googleFailed = params.get('error') === 'google';
  const [mode, setMode] = useState<'signin' | 'signup'>(params.get('mode') === 'signin' || linkFailed || googleFailed ? 'signin' : 'signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  // An email link opened in a different browser can't finish the sign-in, but the
  // email is confirmed by then, so signing in with the password works.
  const [err, setErr] = useState<string | null>(
    linkFailed ? 'That link could not sign you in here, but your email is confirmed. Sign in with your password.'
      : googleFailed ? 'Google sign-in did not finish. Try again.' : null,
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
      // the email link always goes home, so what they signed up for goes on the account (see after-sign-in)
      const query = new URLSearchParams(next.split('?')[1]);
      const invite = next.startsWith('/join?') ? tidyCode(query.get('code') ?? '') : '';
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: callback(), ...(keep ? { data: { first_run: query.get('run') } } : invite ? { data: { invite } } : {}) },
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
    await startGoogle(next);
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
      <TopBar border={false} back={{ href: keep && club ? '/play' : '/', label: 'Back' }} />
      <main className="album auth">
        <div className="album-pages">
          <section className="album-left auth-left">
            <span className="album-stamp">Season 26/27</span>
            {club && run?.result ? (
              <div className="fd-keep"><ShareCard card={run.result.card} /></div>
            ) : (
              <>
                <div className="auth-slot"><YouSticker /></div>
                <p className="px auth-line">Football&apos;s next<br /><span>Special One...?</span></p>
              </>
            )}
          </section>

          <section className="album-right auth-right">
            <div className="auth-form">
              {mode === 'signup' && !keep && <Steps at={0} next={params.get('next')} />}
              <h1 className={`px auth-title${mode === 'signup' || keep ? ' long' : ''}`}>{keep ? `Keep ${club?.name ?? 'your club'}` : mode === 'signup' ? 'Create account' : 'Sign in'}</h1>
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
                    <button type="submit" className="btn primary full large" disabled={busy}>
                      {mode === 'signup' ? 'Create account' : 'Sign in'} <Icon name="arrow" size={16} />
                    </button>
                    {err && <p className="err" role="alert" style={{ margin: 0 }}>{err}</p>}
                  </form>
                  {club && <Link href="/play" className="btn full"><Icon name="back" size={14} /> Not now</Link>}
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
