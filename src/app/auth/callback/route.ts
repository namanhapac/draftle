import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { afterSignIn } from '@/lib/first/after-sign-in';

// Google sign-in and email confirmation links land here with ?code=...
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const nextParam = url.searchParams.get('next') ?? '/games';
  const next = nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/games';
  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(await afterSignIn(data.user, next), url.origin));
  }
  return NextResponse.redirect(new URL(`/login?error=auth&next=${encodeURIComponent(next)}`, url.origin));
}
