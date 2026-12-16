/**
 * Tenant context middleware (TEN-002, TEN-006).
 *
 * Resolves X-Tenant-Id once and attaches the tenant, its plan and the
 * subscription mirror status. No downstream code reads the raw header.
 */

const tenantRepository = require('../repositories/tenant.repository');
const { effectiveStatus, isEntitled } = require('../services/entitlement');
const { sendError } = require('../lib/responses');
const { toSafeInteger } = require('../config/pricing');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

module.exports = async (req, res, next) => {
  try {
    const tenantId = req.headers['x-tenant-id'];

    if (!tenantId) {
      return sendError(res, 400, 'tenant_required', 'X-Tenant-Id header is required.', [
        { field: 'X-Tenant-Id', issue: 'missing' }
      ], req);
    }

    if (typeof tenantId !== 'string' || !UUID_RE.test(tenantId)) {
      return sendError(res, 404, 'unknown_tenant', 'Unknown tenant', [
        { field: 'X-Tenant-Id', issue: 'invalid_format' }
      ], req);
    }

    const row = await tenantRepository.findTenantContext(tenantId);

    if (!row) {
      return sendError(res, 404, 'unknown_tenant', 'Unknown tenant', [
        { field: 'X-Tenant-Id', issue: 'not_found' }
      ], req);
    }

    // TEN-006: the subscription mirror wins a disagreement, and the
    // mismatch is reported once per request rather than silently resolved.
    if (row.subscription_plan_code && row.subscription_plan_code !== row.plan_code) {
      console.warn(JSON.stringify({
        level: 'alert',
        event: 'plan_mismatch',
        tenantId: row.id,
        tenantPlan: row.plan_code,
        subscriptionPlan: row.subscription_plan_code
      }));
    }

    req.context.tenant = {
      id: row.id,
      name: row.name,
      email: row.email,
      planCode: row.subscription_plan_code || row.plan_code
    };
    req.context.plan = {
      code: row.subscription_plan_code || row.plan_code,
      name: row.plan_name,
      apiCallsLimit: toSafeInteger(row.api_calls_limit),
      tokensLimit: toSafeInteger(row.tokens_limit),
      priceMicros: toSafeInteger(row.price_micros),
      isPurchasable: row.is_purchasable
    };
    req.context.subscription = {
      status: effectiveStatus(row.subscription_status),
      entitled: isEntitled(row.subscription_status),
      stripeCustomerId: row.stripe_customer_id || null,
      stripeSubscriptionId: row.stripe_subscription_id || null
    };

    return next();
  } catch (error) {
    return next(error);
  }
};
