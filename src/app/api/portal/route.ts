import { CustomerPortal } from '@polar-sh/nextjs';
import { createClient } from '@/lib/supabase/server';
import { APP_URL, POLAR_SERVER } from '@/lib/polar/env';

// Polar's customer portal (receipts, cancel, change card) for the signed-in user.
export const GET = CustomerPortal({
  accessToken: process.env.POLAR_ACCESS_TOKEN!,
  returnUrl: `${APP_URL}/account`,
  environment: POLAR_SERVER,
  getCustomerId: async () => {
    const supabase = await createClient();
    const { data: auth } = await supabase.auth.getClaims();
    if (!auth?.claims) return '';
    const { data } = await supabase.from('profiles').select('polar_customer_id').eq('id', auth.claims.sub).single();
    return data?.polar_customer_id ?? '';
  },
});
