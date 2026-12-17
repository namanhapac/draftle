import { Webhooks } from '@polar-sh/nextjs';
import { createAdminClient } from '@/lib/supabase/admin';

// Polar -> Supabase: keep subscriptions and profiles.plan in sync.
// Configure in Polar: Settings > Webhooks > https://<your domain>/api/webhooks/polar
// Events: subscription.created, subscription.updated, subscription.active,
// subscription.canceled, subscription.revoked, order.paid.
// The signature is checked with POLAR_WEBHOOK_SECRET before anything runs.

type SubscriptionLike = {
  id: string;
  status: string;
  product_id: string;
  customer_id: string;
  current_period_end?: Date | string | null;
  cancel_at_period_end?: boolean;
  customer: { external_id?: string | null };
};

const ACTIVE = new Set(['active', 'trialing']);

async function syncSubscription(sub: SubscriptionLike) {
  const userId = sub.customer.external_id;
  if (!userId) {
    console.warn('polar subscription without external_customer_id', sub.id);
    return;
  }
  const admin = createAdminClient();
  const periodEnd = sub.current_period_end ? new Date(sub.current_period_end).toISOString() : null;
  const { error } = await admin.from('subscriptions').upsert({
    id: sub.id,
    user_id: userId,
    polar_customer_id: sub.customer_id,
    product_id: sub.product_id,
    status: sub.status,
    current_period_end: periodEnd,
    cancel_at_period_end: sub.cancel_at_period_end ?? false,
    updated_at: new Date().toISOString(),
  });
  if (error) throw error;

  // Pro while any subscription is active (canceled ones stay active until period end)
  const { data: subs } = await admin.from('subscriptions').select('status').eq('user_id', userId);
  const pro = (subs ?? []).some((s) => ACTIVE.has(s.status));
  const { error: e2 } = await admin
    .from('profiles')
    .update({ plan: pro ? 'pro' : 'free', polar_customer_id: sub.customer_id })
    .eq('id', userId);
  if (e2) throw e2;
}

export const POST = Webhooks({
  webhookSecret: process.env.POLAR_WEBHOOK_SECRET!,
  onSubscriptionCreated: async (p) => syncSubscription(p.data as unknown as SubscriptionLike),
  onSubscriptionUpdated: async (p) => syncSubscription(p.data as unknown as SubscriptionLike),
  onSubscriptionActive: async (p) => syncSubscription(p.data as unknown as SubscriptionLike),
  onSubscriptionCanceled: async (p) => syncSubscription(p.data as unknown as SubscriptionLike),
  onSubscriptionRevoked: async (p) => syncSubscription(p.data as unknown as SubscriptionLike),
  onSubscriptionUncanceled: async (p) => syncSubscription(p.data as unknown as SubscriptionLike),
  onOrderPaid: async (p) => {
    // One-off purchases (e.g. a season pass) land here. Nothing is sold as a
    // one-off yet, so just remember the customer id.
    const userId = p.data.customer?.external_id;
    if (userId) {
      await createAdminClient().from('profiles').update({ polar_customer_id: p.data.customer_id }).eq('id', userId);
    }
  },
});
