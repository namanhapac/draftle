import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { afterSignIn } from '@/lib/first/after-sign-in';

// Email links (confirm sign-up, reset password, magic link) land here with
// ?token_hash=...&type=... (see supabase/templates). Unlike the ?code= flow this
// works in any browser, not only the one that started the sign-up.
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type') as EmailOtpType | null;
  const nextParam = url.searchParams.get('next') ?? '/games';
  const next = nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/games';
  if (tokenHash && type) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) return NextResponse.redirect(new URL(await afterSignIn(data.user, next), url.origin));
  }
  return NextResponse.redirect(new URL(`/login?error=auth&next=${encodeURIComponent(next)}`, url.origin));
}
