'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import Link from 'next/link';
import { TopBar } from '@/components/shell';
import { Icon } from '@/components/ui';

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

  const bar = <TopBar right={<Link className="btn small" href="/games"><Icon name="list" size={12} /> My games</Link>} />;
  if (!profile) return <main>{bar}<div className="narrow"><span className="lbl">Loading</span></div></main>;
  return (
    <main>
      {bar}
      <div className="narrow">
        <h1 className="title" style={{ marginBottom: 24 }}>Account</h1>
        <section className="panel shadow">
          {[
            ['Name', profile.display_name],
            ['Club', profile.favorite_team ?? '–'],
            ['Plan', profile.plan === 'free' ? 'Free' : profile.plan],
          ].map(([k, v]) => (
            <div key={k} className="row" style={{ justifyContent: 'space-between', padding: '14px 18px', borderBottom: '2px solid var(--ground-2)' }}>
              <span className="lbl">{k}</span>
              <span style={{ fontWeight: 700 }}>{v}</span>
            </div>
          ))}
          <div className="row" style={{ padding: 16 }}>
            {profile.plan === 'free' && <a className="btn primary" href="/api/checkout"><Icon name="star" /> Upgrade</a>}
            {profile.polar_customer_id && <a className="btn" href="/api/portal"><Icon name="gear" /> Manage billing</a>}
            <button className="btn" onClick={signOut} style={{ marginLeft: 'auto' }}><Icon name="out" /> Sign out</button>
          </div>
        </section>
      </div>
    </main>
  );
}
