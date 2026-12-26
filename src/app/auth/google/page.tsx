'use client';
import { useEffect } from 'react';
import { Loader } from '@/components/ui';
import { takeGoogle } from '@/lib/google';
import { finishGoogle } from './actions';

// Google sends people back here with an ID token after the # (never sent to a server log).
export default function GoogleReturn() {
  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get('id_token');
    const saved = takeGoogle();
    const next = saved?.next ?? '/games';
    window.history.replaceState(null, '', window.location.pathname);
    const done = token && saved ? finishGoogle(token, saved.nonce, next).catch(() => null) : Promise.resolve(null);
    done.then((to) => window.location.replace(to ?? `/login?error=google&next=${encodeURIComponent(next)}`));
  }, []);
  return <Loader />;
}
