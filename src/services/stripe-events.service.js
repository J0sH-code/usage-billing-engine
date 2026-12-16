/**
 * Stripe webhook verification, deduplication, and plan-sync service
 * (BILL-003 … BILL-007, BILL-010 … BILL-012, ADR-0003).
 */

const pool = require('../config/database');
const stripeConfig = require('../config/stripe');
const subscriptionRepo = require('../repositories/subscription.repository');
const { isEntitled } = require('./entitlement');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const HANDLED_EVENT_TYPES = new Set([
  'checkout.session.completed',
  'customer.subscription.updated',
  'customer.subscription.deleted'
]);

const VALID_SUBSCRIPTION_STATUSES = new Set([
  'active',
  'trialing',
  'past_due',
  'unpaid',
  'canceled',
  'incomplete',
  'incomplete_expired',
  'paused'
]);

let beforeDispatchHook = null;

function setWebhookTestHook(hook) {
  beforeDispatchHook = hook;
}

function resetWebhookTestHook() {
  beforeDispatchHook = null;
}

function extractId(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && typeof value.id === 'string') return value.id;
  return null;
}

function fromUnixSeconds(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null;
  return new Date(seconds * 1000).toISOString();
}

function normalizeStatus(status, fallback = 'active') {
  if (typeof status === 'string' && VALID_SUBSCRIPTION_STATUSES.has(status)) {
    return status;
  }
  return fallback;
}

async function resolveTenant(client, { metadataTenantId, clientReferenceId, stripeSubscriptionId, stripeCustomerId }) {
  const candidateIds = [metadataTenantId, clientReferenceId].filter(
    (id) => typeof id === 'string' && UUID_RE.test(id)
  );

  for (const candidateId of candidateIds) {
    const tenant = await subscriptionRepo.findTenantById(candidateId, client);
    if (tenant) return tenant;
  }

  if (stripeSubscriptionId) {
    const sub = await subscriptionRepo.findSubscriptionByStripeSubscriptionId(stripeSubscriptionId, client);
    if (sub) {
      const tenant = await subscriptionRepo.findTenantById(sub.tenant_id, client);
      if (tenant) return tenant;
    }
  }

  if (stripeCustomerId) {
    const sub = await subscriptionRepo.findSubscriptionByStripeCustomerId(stripeCustomerId, client);
    if (sub) {
      const tenant = await subscriptionRepo.findTenantById(sub.tenant_id, client);
      if (tenant) return tenant;
    }
  }

  return null;
}

async function resolvePlanCode(client, { priceId, metadataPlanCode, fallbackPlanCode }) {
  if (priceId) {
    const byPrice = await subscriptionRepo.findPlanByStripePriceId(priceId, client);
    if (byPrice) return byPrice.code;

    const configuredProPrice = stripeConfig.getConfiguredPriceIdPro();
    if (configuredProPrice && priceId === configuredProPrice) {
      return 'pro';
    }
  }

  if (typeof metadataPlanCode === 'string' && metadataPlanCode.trim() !== '') {
    const byCode = await subscriptionRepo.findPlanByCode(metadataPlanCode.trim(), client);
    if (byCode) return byCode.code;
  }

  return fallbackPlanCode || 'free';
}

async function handleCheckoutCompleted(client, event, stripe) {
  const session = event.data?.object || {};
  const stripeCustomerId = extractId(session.customer);
  const stripeSubscriptionId = extractId(session.subscription);

  let subscriptionObj = typeof session.subscription === 'object' && session.subscription !== null
    ? session.subscription
    : null;

  if (!subscriptionObj && stripeSubscriptionId && stripe.subscriptions && typeof stripe.subscriptions.retrieve === 'function') {
    subscriptionObj = await stripe.subscriptions.retrieve(stripeSubscriptionId);
  }

  const tenant = await resolveTenant(client, {
    metadataTenantId: session.metadata?.tenant_id || subscriptionObj?.metadata?.tenant_id,
    clientReferenceId: session.client_reference_id,
    stripeSubscriptionId,
    stripeCustomerId
  });

  if (!tenant) {
    return { ignored: true, reason: 'unknown_tenant' };
  }

  const existingSub = await subscriptionRepo.findSubscriptionByTenantId(tenant.id, client);
  const resolvedCustomerId = stripeCustomerId || existingSub?.stripe_customer_id;
  if (!resolvedCustomerId) {
    throw new Error('Checkout session completed without a Stripe customer ID');
  }

  const priceId = subscriptionObj?.items?.data?.[0]?.price?.id || null;
  const planCode = await resolvePlanCode(client, {
    priceId,
    metadataPlanCode: session.metadata?.plan_code || subscriptionObj?.metadata?.plan_code,
    fallbackPlanCode: existingSub?.plan_code || tenant.plan_code
  });
  const status = normalizeStatus(subscriptionObj?.status, 'active');

  await subscriptionRepo.upsertSubscription(client, {
    tenantId: tenant.id,
    stripeCustomerId: resolvedCustomerId,
    stripeSubscriptionId,
    planCode,
    status,
    currentPeriodStart: fromUnixSeconds(subscriptionObj?.current_period_start),
    currentPeriodEnd: fromUnixSeconds(subscriptionObj?.current_period_end),
    cancelAtPeriodEnd: Boolean(subscriptionObj?.cancel_at_period_end)
  });

  if (isEntitled(status)) {
    await subscriptionRepo.updateTenantPlan(client, tenant.id, planCode);
  }

  return { ignored: false };
}

async function handleSubscriptionUpdated(client, event) {
  const sub = event.data?.object || {};
  const stripeSubscriptionId = extractId(sub.id);
  const stripeCustomerId = extractId(sub.customer);

  const tenant = await resolveTenant(client, {
    metadataTenantId: sub.metadata?.tenant_id,
    stripeSubscriptionId,
    stripeCustomerId
  });

  if (!tenant) {
    return { ignored: true, reason: 'unknown_tenant' };
  }

  const existingSub = await subscriptionRepo.findSubscriptionByTenantId(tenant.id, client);
  const resolvedCustomerId = stripeCustomerId || existingSub?.stripe_customer_id;
  if (!resolvedCustomerId) {
    throw new Error('Subscription event missing Stripe customer ID');
  }

  const status = normalizeStatus(sub.status, existingSub?.status || 'active');
  const priceId = sub.items?.data?.[0]?.price?.id || null;
  const resolvedPlan = await resolvePlanCode(client, {
    priceId,
    metadataPlanCode: sub.metadata?.plan_code,
    fallbackPlanCode: existingSub?.plan_code || tenant.plan_code
  });
  const effectivePlanCode = status === 'canceled' ? 'free' : resolvedPlan;

  await subscriptionRepo.upsertSubscription(client, {
    tenantId: tenant.id,
    stripeCustomerId: resolvedCustomerId,
    stripeSubscriptionId,
    planCode: effectivePlanCode,
    status,
    currentPeriodStart: fromUnixSeconds(sub.current_period_start),
    currentPeriodEnd: fromUnixSeconds(sub.current_period_end),
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end)
  });

  if (isEntitled(status)) {
    await subscriptionRepo.updateTenantPlan(client, tenant.id, effectivePlanCode);
  } else if (status === 'canceled') {
    await subscriptionRepo.updateTenantPlan(client, tenant.id, 'free');
  }

  return { ignored: false };
}

async function handleSubscriptionDeleted(client, event) {
  const sub = event.data?.object || {};
  const stripeSubscriptionId = extractId(sub.id);
  const stripeCustomerId = extractId(sub.customer);

  const tenant = await resolveTenant(client, {
    metadataTenantId: sub.metadata?.tenant_id,
    stripeSubscriptionId,
    stripeCustomerId
  });

  if (!tenant) {
    return { ignored: true, reason: 'unknown_tenant' };
  }

  const existingSub = await subscriptionRepo.findSubscriptionByTenantId(tenant.id, client);
  const resolvedCustomerId = stripeCustomerId || existingSub?.stripe_customer_id;
  if (!resolvedCustomerId) {
    throw new Error('Subscription deleted event missing Stripe customer ID');
  }

  await subscriptionRepo.upsertSubscription(client, {
    tenantId: tenant.id,
    stripeCustomerId: resolvedCustomerId,
    stripeSubscriptionId,
    planCode: 'free',
    status: 'canceled',
    currentPeriodStart: fromUnixSeconds(sub.current_period_start),
    currentPeriodEnd: fromUnixSeconds(sub.current_period_end),
    cancelAtPeriodEnd: false
  });

  await subscriptionRepo.updateTenantPlan(client, tenant.id, 'free');

  return { ignored: false };
}

async function processWebhook({ rawBody, signature }) {
  const stripe = stripeConfig.getStripeClient();
  const webhookSecret = stripeConfig.getWebhookSecret();

  if (!stripe || !webhookSecret) {
    return {
      ok: false,
      status: 503,
      code: 'billing_not_configured',
      message: 'Stripe webhook verification is not configured.',
      details: null
    };
  }

  if (!Buffer.isBuffer(rawBody) || !signature || typeof signature !== 'string') {
    return {
      ok: false,
      status: 400,
      code: 'invalid_signature',
      message: 'Missing or invalid Stripe-Signature header.',
      details: null
    };
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (_) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_signature',
      message: 'Stripe webhook signature verification failed.',
      details: null
    };
  }

  if (!event || typeof event.id !== 'string' || typeof event.type !== 'string') {
    return {
      ok: false,
      status: 400,
      code: 'invalid_signature',
      message: 'Unparseable Stripe webhook event.',
      details: null
    };
  }

  // Insert dedupe record BEFORE dispatch so a rolled-back handler keeps the
  // event visible as 'processing' and retryable (BILL-004, BILL-007, ADR-0003).
  const claimed = await subscriptionRepo.claimStripeEvent({
    id: event.id,
    type: event.type,
    apiVersion: event.api_version,
    payload: event
  });

  if (!claimed) {
    const existing = await subscriptionRepo.findStripeEvent(event.id);
    if (existing && (existing.status === 'processed' || existing.status === 'ignored')) {
      return {
        ok: true,
        status: 200,
        body: { received: true, duplicate: true }
      };
    }
  }

  if (!HANDLED_EVENT_TYPES.has(event.type)) {
    await subscriptionRepo.markStripeEventStatus(event.id, 'ignored', 'unsupported_event');
    return {
      ok: true,
      status: 200,
      body: { received: true, ignored: true, reason: 'unsupported_event' }
    };
  }

  const client = await pool.connect();
  let inTransaction = false;

  try {
    await client.query('BEGIN');
    inTransaction = true;

    if (typeof beforeDispatchHook === 'function') {
      await beforeDispatchHook(event);
    }

    let outcome;
    if (event.type === 'checkout.session.completed') {
      outcome = await handleCheckoutCompleted(client, event, stripe);
    } else if (event.type === 'customer.subscription.updated') {
      outcome = await handleSubscriptionUpdated(client, event);
    } else {
      outcome = await handleSubscriptionDeleted(client, event);
    }

    if (outcome.ignored) {
      await subscriptionRepo.markStripeEventStatus(event.id, 'ignored', outcome.reason, client);
      await client.query('COMMIT');
      inTransaction = false;

      console.warn(JSON.stringify({
        level: 'alert',
        event: 'stripe_unknown_tenant',
        stripeEventId: event.id,
        eventType: event.type
      }));

      return {
        ok: true,
        status: 200,
        body: { received: true, ignored: true, reason: outcome.reason }
      };
    }

    await subscriptionRepo.markStripeEventStatus(event.id, 'processed', null, client);
    await client.query('COMMIT');
    inTransaction = false;

    return {
      ok: true,
      status: 200,
      body: { received: true, duplicate: false }
    };
  } catch (error) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // Keep the original handler error.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  processWebhook,
  setWebhookTestHook,
  resetWebhookTestHook
};
