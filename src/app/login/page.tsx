'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

// Create account / Sign in (screen map step 2). Email + password with a
// confirmation email, or Continue with Google.
function LoginForm() {
  const params = useSearchParams();
  const next = params.get('next')?.startsWith('/') ? params.get('next')! : '/games';
  const router = useRouter();
  const [mode, setMode] = useState<'signin' | 'signup'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [team, setTeam] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const supabase = createClient();
  const callback = () => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (mode === 'signup') {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: callback(), data: { favorite_team: team } },
      });
      if (error) setErr(error.message);
      else setMsg('Check your inbox to confirm your email, then come back here.');
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setErr(error.message);
      else router.replace(next);
    }
  }

  async function google() {
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callback() } });
    if (error) setErr(error.message);
  }

  return (
    <main>
      <h1>{mode === 'signup' ? 'Create account' : 'Sign in'}</h1>
      <button className="ghost" onClick={google}>Continue with Google</button>
      <form onSubmit={submit} className="card">
        <label>Email</label>
        <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label>Password</label>
        <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
        {mode === 'signup' && (
          <>
            <label>Favorite team</label>
            <input value={team} onChange={(e) => setTeam(e.target.value)} placeholder="e.g. Barcelona" />
          </>
        )}
        <p><button type="submit">{mode === 'signup' ? 'Create account' : 'Sign in'}</button></p>
        {msg && <p>{msg}</p>}
        {err && <p className="err">{err}</p>}
      </form>
      <button className="ghost" onClick={() => setMode(mode === 'signup' ? 'signin' : 'signup')}>
        {mode === 'signup' ? 'Already have an account? Sign in' : 'No account? Create account'}
      </button>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
