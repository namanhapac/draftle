// Public Supabase settings (safe in the browser).
// Only the origin is used, so a URL pasted with a path (e.g. .../rest/v1/) or a
// trailing slash still works.
const rawUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
export const SUPABASE_URL = rawUrl ? new URL(rawUrl).origin : '';
export const SUPABASE_PUBLISHABLE_KEY = (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '').trim();
