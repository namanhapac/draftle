'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { CloseLink, PitchPanel, Split, Steps, TopBar } from '@/components/shell';
import { Icon, Sprite } from '@/components/ui';

const TEAMS = ['Barcelona', 'Real Madrid', 'Arsenal', 'Liverpool', 'Man City', 'Man United', 'Bayern München', 'PSG', 'Juventus', 'Inter'];

// Sign in / Create account. Asked only when someone starts or joins a game.
function LoginForm() {
  const params = useSearchParams();
  const next = params.get('next')?.startsWith('/') ? params.get('next')! : '/games';
  const router = useRouter();
  const [mode, setMode] = useState<'signin' | 'signup'>(params.get('mode') === 'signin' ? 'signin' : 'signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [team, setTeam] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const supabase = createClient();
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
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: callback() });
    setErr(error ? error.message : null);
    if (!error) setSent(true);
  }

  const art = (
    <PitchPanel>
      <span aria-hidden="true" style={{ position: 'absolute', left: '50%', top: 0, bottom: 0, width: 4, background: '#EADCBE', opacity: 0.8 }} />
      <span aria-hidden="true" style={{ position: 'absolute', left: 'calc(50% - 118px)', top: 'calc(50% - 118px)', width: 236, height: 236, borderRadius: '50%', border: '4px solid #EADCBE', opacity: 0.8 }} />
      <div style={{ position: 'relative', border: '3px solid var(--ink)', boxShadow: '6px 6px 0 var(--ink)', background: 'var(--card)' }}>
        <Sprite src="portrait-3.png" w={256} h={320} />
      </div>
      <Sprite src="/brand/ball.png" w={90} h={90} style={{ position: 'relative', marginLeft: -6, marginTop: 160 }} />
    </PitchPanel>
  );

  return (
    <>
      <TopBar right={<CloseLink />} />
      <Split art={art}>
        <div className="stack" style={{ gap: 18 }}>
          {mode === 'signup' && <Steps at={0} />}
          <h1 className="title">{mode === 'signup' ? 'Create account' : 'Sign in'}</h1>

          {sent ? (
            <div className="panel shadow pad stack">
              <div className="row"><Icon name="mail" size={20} /><strong>Check your inbox</strong></div>
              <p style={{ margin: 0 }}>We sent a link to <strong>{email}</strong>. Open it on this device to carry on.</p>
              <button className="btn small" onClick={() => setSent(false)}><Icon name="back" size={12} /> Use another email</button>
            </div>
          ) : (
            <>
              <button type="button" className="btn full" onClick={google}><Icon name="mail" size={14} /> Continue with Google</button>
              <div className="row" style={{ gap: 16, flexWrap: 'nowrap' }}>
                <hr className="divider" style={{ flex: 1, borderColor: 'var(--ground-3)' }} />
                <span className="lbl" style={{ fontSize: 10 }}>or</span>
                <hr className="divider" style={{ flex: 1, borderColor: 'var(--ground-3)' }} />
              </div>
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
                  <button type="button" onClick={forgot} style={{ alignSelf: 'flex-end', background: 'none', border: 0, fontWeight: 700, textDecoration: 'underline', cursor: 'pointer', padding: 0 }}>Forgot password</button>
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
              <p style={{ margin: 0 }}>
                {mode === 'signup' ? 'Already have an account? ' : 'No account? '}
                <button type="button" onClick={() => { setMode(mode === 'signup' ? 'signin' : 'signup'); setErr(null); }} style={{ background: 'none', border: 0, padding: 0, fontWeight: 700, textDecoration: 'underline', cursor: 'pointer' }}>
                  {mode === 'signup' ? 'Sign in' : 'Create account'}
                </button>
              </p>
            </>
          )}
        </div>
      </Split>
    </>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
