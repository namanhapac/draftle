'use client';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useRequireUser } from '@/lib/hooks/useUser';
import { Steps, TO_GAMES, TopBar } from '@/components/shell';
import { Loader } from '@/components/ui';
import { ManagerEditor, type ManagerDraft } from '@/components/ManagerEditor';
import { DEFAULT_PICKS, asLook, lookOf, randomPicks, type Look, type Philosophy } from '@/lib/kit';
import { ProfileMenu } from '@/components/ProfileMenu';

function ManagerPage() {
  const userId = useRequireUser();
  const router = useRouter();
  const next = useSearchParams().get('next');
  const [draft, setDraft] = useState<ManagerDraft | null>(null);
  const [first, setFirst] = useState(false);
  const [saved, setSaved] = useState<{ name: string; look: Look | null; staff: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    createClient().from('profiles').select('display_name, manager_look, philosophy, is_staff').eq('id', userId).maybeSingle().then(({ data }) => {
      const look = asLook(data?.manager_look);
      setFirst(!look);
      setSaved({ name: data?.display_name ?? '', look, staff: !!data?.is_staff });
      setDraft({
        name: data?.display_name ?? '',
        picks: look?.picks ?? (look ? DEFAULT_PICKS : randomPicks(0)),
        philosophy: (data?.philosophy as Philosophy) ?? 'cool',
      });
    });
  }, [userId]);

  async function save(d: ManagerDraft) {
    if (!userId) return;
    setSaving(true);
    setError(null);
    const { error } = await createClient().from('profiles')
      .update({ display_name: d.name.slice(0, 40), manager_look: lookOf(d.picks), philosophy: d.philosophy })
      .eq('id', userId);
    setSaving(false);
    if (error) return setError(error.message);
    router.replace(next && next.startsWith('/') ? next : '/games');
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--ground) radial-gradient(#dccaa4 1.5px, transparent 1.5px) 0 0 / 18px 18px' }}>
      <TopBar back={first || !saved ? undefined : TO_GAMES} right={saved && !first ? <ProfileMenu name={saved.name} look={saved.look} staff={saved.staff} /> : undefined} />
      <main className="page" style={{ maxWidth: 1180, paddingTop: 36 }}>
        {first && <Steps at={1} next={next} />}
        <h1 className="title" style={{ fontSize: 52, marginBottom: 24 }}>Your manager</h1>
        {!draft && <Loader />}
        {draft && <ManagerEditor initial={draft} onSave={save} saving={saving} error={error} cta={first ? 'Save manager' : 'Save changes'} />}
      </main>
    </div>
  );
}

export default function Page() {
  return <Suspense><ManagerPage /></Suspense>;
}
