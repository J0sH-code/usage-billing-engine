/**
 * Tenant repository: SQL and row mapping for tenant/plan/subscription context.
 * No business decisions live here (PLAT-001, TEN-002).
 */

const pool = require('../config/database');

async function findTenantContext(tenantId, client = pool) {
  const { rows } = await client.query(
    `SELECT t.id, t.name, t.email, t.plan_code,
            s.plan_code AS subscription_plan_code,
            s.status AS subscription_status,
            s.stripe_customer_id,
            s.stripe_subscription_id,
            p.name AS plan_name,
            p.api_calls_limit, p.tokens_limit, p.price_micros, p.is_purchasable
     FROM tenants t
     LEFT JOIN subscriptions s ON s.tenant_id = t.id
     JOIN plans p ON p.code = COALESCE(s.plan_code, t.plan_code)
     WHERE t.id = $1`,
    [tenantId]
  );
  return rows[0] || null;
}

module.exports = { findTenantContext };
