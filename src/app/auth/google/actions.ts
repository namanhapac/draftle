'use server';
import { createClient } from '@/lib/supabase/server';
import { afterSignIn } from '@/lib/first/after-sign-in';

/** Trade Google's ID token for a session. Returns where to go, or null if it was refused. */
export async function finishGoogle(token: string, nonce: string, next: string): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithIdToken({ provider: 'google', token, nonce });
  if (error) {
    console.error('Google sign-in refused:', error.message);
    return null;
  }
  return afterSignIn(data.user, next.startsWith('/') && !next.startsWith('//') ? next : '/games');
}
