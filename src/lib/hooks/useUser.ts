'use client';
import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

/** Client-side: the signed-in user id, or send them to /login and back. */
export function useRequireUser() {
  const [userId, setUserId] = useState<string | null>(null);
  const router = useRouter();
  const path = usePathname();
  useEffect(() => {
    const supabase = createClient();
    // getSession reads the saved session (refreshing it if needed) without asking
    // the auth server, so a slow or dropped connection no longer looks like
    // "signed out" and bounces people to /login. RLS still guards every read.
    let live = true;
    const toLogin = () => router.replace(`/login?next=${encodeURIComponent(path + window.location.search)}`);
    const check = (tries: number) => supabase.auth.getSession().then(({ data, error }) => {
      if (!live) return;
      if (data.session) return setUserId(data.session.user.id);
      if (error && tries > 0) return void setTimeout(() => check(tries - 1), 1500);
      toLogin();
    });
    check(2);
    return () => { live = false; };
  }, [router, path]);
  return userId;
}

/** Signed-in pages that need a manager figurine send new accounts to make one first. */
export function useRequireManager(userId: string | null) {
  const router = useRouter();
  useEffect(() => {
    if (!userId) return;
    createClient().from('profiles').select('manager_look').eq('id', userId).maybeSingle().then(({ data }) => {
      if (!data?.manager_look) router.replace(`/manager?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    });
  }, [userId, router]);
}
