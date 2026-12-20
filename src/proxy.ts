import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from '@/lib/supabase/env';

// Refreshes the Supabase session cookie once per navigation.
export async function proxy(request: NextRequest) {
  // Auth links that fall back to the site root (redirect URL not allow-listed in
  // Supabase) still carry ?code=: finish them in the callback. Lobby codes use
  // ?code= too (/join?code=DRFT-7K2Q invite links): leave those alone.
  const code = request.nextUrl.searchParams.get('code');
  const path = request.nextUrl.pathname;
  const lobbyCode = /^DRFT-/i.test(code ?? '') || path === '/join';
  if (code && !lobbyCode && path !== '/auth/callback') {
    const to = new URL('/auth/callback', request.url);
    to.searchParams.set('code', code);
    return NextResponse.redirect(to);
  }
  let response = NextResponse.next({ request });
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [k, v] of Object.entries(headers ?? {})) response.headers.set(k, v);
      },
    },
  });
  await supabase.auth.getClaims();
  return response;
}

export const config = {
  // skip static files, images and webhooks/jobs (they don't use cookies)
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api/webhooks|api/jobs|.*\\.(?:png|jpg|svg|ico|woff2)$).*)'],
};
