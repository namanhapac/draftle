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
    supabase.auth.getUser().then(({ data }) => {
      if (!data.user) router.replace(`/login?next=${encodeURIComponent(path + window.location.search)}`);
      else setUserId(data.user.id);
    });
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
