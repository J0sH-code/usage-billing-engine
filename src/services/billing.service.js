/**
 * Billing Checkout service (BILL-001, BILL-002, BILL-010).
 *
 * Creates Stripe test-mode Checkout sessions for purchasable plans.
 * Never mutates tenants.plan_code or subscriptions — only verified webhooks do.
 */

const subscriptionRepo = require('../repositories/subscription.repository');
const stripeConfig = require('../config/stripe');

async function resolveStripeCustomerId(stripe, tenant) {
  const existing = await subscriptionRepo.findSubscriptionByTenantId(tenant.id);
  if (existing && existing.stripe_customer_id && !existing.stripe_customer_id.startsWith('cus_seed_')) {
    return existing.stripe_customer_id;
  }

  if (stripe.customers && typeof stripe.customers.list === 'function' && tenant.email) {
    const listed = await stripe.customers.list({ email: tenant.email, limit: 1 });
    if (listed && Array.isArray(listed.data) && listed.data.length > 0) {
      return listed.data[0].id;
    }
  }

  const created = await stripe.customers.create({
    email: tenant.email,
    name: tenant.name,
    metadata: { tenant_id: tenant.id }
  });
  return created.id;
}

async function createCheckoutSession({ tenant, planCode, successUrl, cancelUrl }) {
  const plan = await subscriptionRepo.findPlanByCode(planCode);
  if (!plan) {
    return {
      ok: false,
      status: 404,
      code: 'unknown_plan',
      message: `Unknown plan "${planCode}".`,
      details: [{ field: 'planCode', issue: 'not_found' }]
    };
  }

  if (!plan.is_purchasable) {
    return {
      ok: false,
      status: 422,
      code: 'validation_failed',
      message: `Plan "${plan.code}" is not purchasable through Checkout.`,
      details: [{ field: 'planCode', issue: 'not_purchasable' }]
    };
  }

  const stripe = stripeConfig.getStripeClient();
  const priceId = stripeConfig.resolvePriceIdForPlan(plan);
  if (!stripe || !priceId) {
    return {
      ok: false,
      status: 503,
      code: 'billing_not_configured',
      message: 'Stripe test-mode billing is not configured.',
      details: null
    };
  }

  const stripeCustomerId = await resolveStripeCustomerId(stripe, tenant);

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: stripeCustomerId,
    client_reference_id: tenant.id,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: successUrl,
    cancel_url: cancelUrl,
    metadata: {
      tenant_id: tenant.id,
      plan_code: plan.code
    },
    subscription_data: {
      metadata: {
        tenant_id: tenant.id,
        plan_code: plan.code
      }
    }
  });

  const expiresAt = session.expires_at
    ? new Date(session.expires_at * 1000).toISOString()
    : null;

  return {
    ok: true,
    status: 200,
    body: {
      sessionId: session.id,
      checkoutUrl: session.url,
      expiresAt
    }
  };
}

module.exports = { createCheckoutSession };
