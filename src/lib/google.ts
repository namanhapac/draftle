// Google sign-in on our own address. Going straight to Google (not through
// Supabase's page) makes its screen say draf-tle.com. Google hands back a signed
// ID token, which Supabase checks and turns into a session.

// Public id of the "Web client 1" client in Google Cloud (also listed in Supabase).
const CLIENT_ID = '317556887606-m9m461ma24j3g97rp8dlclp7op3108q1.apps.googleusercontent.com';
const KEY = 'google-sign-in';

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** Send the player to Google; /auth/google finishes the sign-in and goes to `next`. */
export async function startGoogle(next: string) {
  // Google gets the hash and Supabase the original, so only this tab can use the token
  const nonce = hex(crypto.getRandomValues(new Uint8Array(32)));
  const hashed = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(nonce))));
  sessionStorage.setItem(KEY, JSON.stringify({ nonce, next }));
  const query = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: `${window.location.origin}/auth/google`,
    response_type: 'id_token',
    scope: 'openid email profile',
    nonce: hashed,
    prompt: 'select_account',
  });
  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${query}`);
}

/** What startGoogle left for the way back. Works once. */
export function takeGoogle(): { nonce: string; next: string } | null {
  const saved = sessionStorage.getItem(KEY);
  sessionStorage.removeItem(KEY);
  return saved ? JSON.parse(saved) : null;
}
