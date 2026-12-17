'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';

interface Profile { display_name: string; favorite_team: string | null; plan: string; polar_customer_id: string | null }

export default function Account() {
  const userId = useRequireUser();
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    if (!userId) return;
    createClient().from('profiles').select('display_name, favorite_team, plan, polar_customer_id').eq('id', userId).single().then(({ data }) => setProfile(data));
  }, [userId]);

  async function signOut() {
    await createClient().auth.signOut();
    router.replace('/');
  }

  if (!profile) return <main className="muted">Loading…</main>;
  return (
    <main>
      <h1>Account</h1>
      <p>{profile.display_name}{profile.favorite_team ? ` · supports ${profile.favorite_team}` : ''}</p>
      <p>Plan: <strong>{profile.plan}</strong></p>
      <div className="row">
        {profile.plan === 'free' && <a className="btn" href="/api/checkout">Upgrade</a>}
        {profile.polar_customer_id && <a className="btn" href="/api/portal">Manage billing</a>}
        <button className="ghost" onClick={signOut}>Sign out</button>
      </div>
    </main>
  );
}
