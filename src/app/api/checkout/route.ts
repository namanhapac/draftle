import { Checkout } from '@polar-sh/nextjs';
import { NextRequest, NextResponse } from 'next/server';
import { currentUserId } from '@/lib/supabase/server';
import { APP_URL, POLAR_SERVER } from '@/lib/polar/env';

const polarCheckout = Checkout({
  accessToken: process.env.POLAR_ACCESS_TOKEN!,
  successUrl: `${APP_URL}/account?checkout_id={CHECKOUT_ID}`,
  returnUrl: `${APP_URL}/account`,
  environment: POLAR_SERVER,
});

// GET /api/checkout?products=<polar product id>
// Ties the checkout to the signed-in account (external_customer_id = user id),
// so the webhook knows whose plan to upgrade.
export async function GET(req: NextRequest) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.redirect(new URL('/login?next=/account', req.url));

  const url = new URL(req.url);
  if (!url.searchParams.get('products')) url.searchParams.set('products', process.env.POLAR_PRO_PRODUCT_ID ?? '');
  url.searchParams.set('external_customer_id', userId);
  return polarCheckout(new NextRequest(url, req));
}
