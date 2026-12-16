/**
 * Subscription and Stripe event repository: SQL and row mapping only.
 * Contains no business decisions (PLAT-001, BILL-004 … BILL-007).
 */

const pool = require('../config/database');

async function findPlanByCode(code, client = pool) {
  const { rows } = await client.query(
    `SELECT code, name, api_calls_limit, tokens_limit, price_micros,
            stripe_price_id, is_purchasable
     FROM plans
     WHERE code = $1`,
    [code]
  );
  return rows[0] || null;
}

async function findPlanByStripePriceId(stripePriceId, client = pool) {
  const { rows } = await client.query(
    `SELECT code, name, api_calls_limit, tokens_limit, price_micros,
            stripe_price_id, is_purchasable
     FROM plans
     WHERE stripe_price_id = $1`,
    [stripePriceId]
  );
  return rows[0] || null;
}

async function findTenantById(tenantId, client = pool) {
  const { rows } = await client.query(
    `SELECT id, name, email, plan_code
     FROM tenants
     WHERE id = $1`,
    [tenantId]
  );
  return rows[0] || null;
}

async function findSubscriptionByTenantId(tenantId, client = pool) {
  const { rows } = await client.query(
    `SELECT id, tenant_id, stripe_customer_id, stripe_subscription_id,
            plan_code, status, current_period_start, current_period_end,
            cancel_at_period_end
     FROM subscriptions
     WHERE tenant_id = $1`,
    [tenantId]
  );
  return rows[0] || null;
}

async function findSubscriptionByStripeCustomerId(stripeCustomerId, client = pool) {
  const { rows } = await client.query(
    `SELECT id, tenant_id, stripe_customer_id, stripe_subscription_id,
            plan_code, status, current_period_start, current_period_end,
            cancel_at_period_end
     FROM subscriptions
     WHERE stripe_customer_id = $1`,
    [stripeCustomerId]
  );
  return rows[0] || null;
}

async function findSubscriptionByStripeSubscriptionId(stripeSubscriptionId, client = pool) {
  const { rows } = await client.query(
    `SELECT id, tenant_id, stripe_customer_id, stripe_subscription_id,
            plan_code, status, current_period_start, current_period_end,
            cancel_at_period_end
     FROM subscriptions
     WHERE stripe_subscription_id = $1`,
    [stripeSubscriptionId]
  );
  return rows[0] || null;
}

async function claimStripeEvent({ id, type, apiVersion, payload }, client = pool) {
  const { rows } = await client.query(
    `INSERT INTO stripe_events (id, type, api_version, status, payload)
     VALUES ($1, $2, $3, 'processing', $4::jsonb)
     ON CONFLICT (id) DO NOTHING
     RETURNING id, status`,
    [id, type, apiVersion || null, JSON.stringify(payload)]
  );
  return rows[0] || null;
}

async function findStripeEvent(id, client = pool) {
  const { rows } = await client.query(
    `SELECT id, type, status, error, received_at, processed_at
     FROM stripe_events
     WHERE id = $1`,
    [id]
  );
  return rows[0] || null;
}

async function markStripeEventStatus(id, status, error = null, client = pool) {
  const truncatedError = error ? String(error).slice(0, 500) : null;
  await client.query(
    `UPDATE stripe_events
     SET status = $2,
         error = $3,
         processed_at = CASE WHEN $2 IN ('processed', 'ignored') THEN now() ELSE processed_at END
     WHERE id = $1`,
    [id, status, truncatedError]
  );
}

async function upsertSubscription(client, {
  tenantId,
  stripeCustomerId,
  stripeSubscriptionId,
  planCode,
  status,
  currentPeriodStart,
  currentPeriodEnd,
  cancelAtPeriodEnd
}) {
  const { rows } = await client.query(
    `INSERT INTO subscriptions (
       tenant_id, stripe_customer_id, stripe_subscription_id, plan_code,
       status, current_period_start, current_period_end, cancel_at_period_end
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (tenant_id) DO UPDATE
     SET stripe_customer_id = EXCLUDED.stripe_customer_id,
         stripe_subscription_id = COALESCE(EXCLUDED.stripe_subscription_id, subscriptions.stripe_subscription_id),
         plan_code = EXCLUDED.plan_code,
         status = EXCLUDED.status,
         current_period_start = COALESCE(EXCLUDED.current_period_start, subscriptions.current_period_start),
         current_period_end = COALESCE(EXCLUDED.current_period_end, subscriptions.current_period_end),
         cancel_at_period_end = EXCLUDED.cancel_at_period_end,
         updated_at = now()
     RETURNING id, tenant_id, stripe_customer_id, stripe_subscription_id,
               plan_code, status, current_period_start, current_period_end,
               cancel_at_period_end`,
    [
      tenantId,
      stripeCustomerId,
      stripeSubscriptionId || null,
      planCode,
      status,
      currentPeriodStart || null,
      currentPeriodEnd || null,
      Boolean(cancelAtPeriodEnd)
    ]
  );
  return rows[0];
}

async function updateTenantPlan(client, tenantId, planCode) {
  await client.query(
    `UPDATE tenants
     SET plan_code = $2,
         updated_at = now()
     WHERE id = $1`,
    [tenantId, planCode]
  );
}

module.exports = {
  findPlanByCode,
  findPlanByStripePriceId,
  findTenantById,
  findSubscriptionByTenantId,
  findSubscriptionByStripeCustomerId,
  findSubscriptionByStripeSubscriptionId,
  claimStripeEvent,
  findStripeEvent,
  markStripeEventStatus,
  upsertSubscription,
  updateTenantPlan
};
