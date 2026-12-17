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
      if (!data.user) router.replace(`/login?next=${encodeURIComponent(path)}`);
      else setUserId(data.user.id);
    });
  }, [router, path]);
  return userId;
}
