'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { TopBar } from '@/components/shell';
import { Icon } from '@/components/ui';

// Reset-password emails sign the user in and land here to pick a new password.
export default function NewPassword() {
  const userId = useRequireUser();
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { error } = await createClient().auth.updateUser({ password });
    setBusy(false);
    if (error) setErr(error.message);
    else router.replace('/games');
  }

  return (
    <main>
      <TopBar right={<Link className="btn small" href="/games"><Icon name="list" size={12} /> My games</Link>} />
      <div className="narrow">
        <h1 className="title" style={{ marginBottom: 24 }}>New password</h1>
        {userId && (
          <form onSubmit={save} className="panel shadow pad stack" style={{ gap: 16 }}>
            <div className="field">
              <label htmlFor="pw">Password</label>
              <div className="input"><Icon name="lock" size={14} color="var(--ink-2)" /><input id="pw" type="password" autoComplete="new-password" required minLength={8} autoFocus value={password} onChange={(e) => setPassword(e.target.value)} /></div>
            </div>
            <button type="submit" className="btn primary full" disabled={busy}><Icon name="lock" size={14} /> Save password</button>
            {err && <p className="err" role="alert" style={{ margin: 0 }}>{err}</p>}
          </form>
        )}
      </div>
    </main>
  );
}
