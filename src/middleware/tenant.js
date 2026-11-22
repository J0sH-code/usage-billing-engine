/**
 * Tenant context middleware (TEN-002, TEN-006).
 *
 * Resolves X-Tenant-Id once and attaches the tenant, its plan and the
 * subscription mirror status. No downstream code reads the raw header.
 */

const pool = require('../config/database');
const { effectiveStatus, isEntitled } = require('../services/entitlement');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function reject(res, status, code, message, details, req) {
  return res.status(status).json({
    error: {
      code,
      message,
      details,
      requestId: req.context?.requestId ?? null
    }
  });
}

module.exports = async (req, res, next) => {
  try {
    const tenantId = req.headers['x-tenant-id'];

    if (!tenantId) {
      return reject(res, 400, 'tenant_required', 'X-Tenant-Id header is required.', [
        { field: 'X-Tenant-Id', issue: 'missing' }
      ], req);
    }

    if (!UUID_RE.test(tenantId)) {
      return reject(res, 404, 'unknown_tenant', 'Unknown tenant', [
        { field: 'X-Tenant-Id', issue: 'invalid_format' }
      ], req);
    }

    const { rows } = await pool.query(
      `SELECT t.id, t.plan_code, s.plan_code AS subscription_plan_code,
              s.status AS subscription_status, p.name AS plan_name,
              p.api_calls_limit, p.tokens_limit, p.price_micros, p.is_purchasable
       FROM tenants t
       LEFT JOIN subscriptions s ON s.tenant_id = t.id
       JOIN plans p ON p.code = COALESCE(s.plan_code, t.plan_code)
       WHERE t.id = $1`,
      [tenantId]
    );

    if (rows.length === 0) {
      return reject(res, 404, 'unknown_tenant', 'Unknown tenant', [
        { field: 'X-Tenant-Id', issue: 'not_found' }
      ], req);
    }

    const row = rows[0];

    // TEN-006: the subscription mirror wins a disagreement, and the
    // mismatch is reported rather than silently resolved.
    if (row.subscription_plan_code && row.subscription_plan_code !== row.plan_code) {
      console.warn(JSON.stringify({
        level: 'alert',
        event: 'plan_mismatch',
        tenantId: row.id,
        tenantPlan: row.plan_code,
        subscriptionPlan: row.subscription_plan_code
      }));
    }

    req.context.tenant = { id: row.id, planCode: row.subscription_plan_code || row.plan_code };
    req.context.plan = {
      code: row.subscription_plan_code || row.plan_code,
      name: row.plan_name,
      apiCallsLimit: Number(row.api_calls_limit),
      tokensLimit: Number(row.tokens_limit),
      priceMicros: Number(row.price_micros),
      isPurchasable: row.is_purchasable
    };
    req.context.subscription = {
      status: effectiveStatus(row.subscription_status),
      entitled: isEntitled(row.subscription_status)
    };

    return next();
  } catch (error) {
    return next(error);
  }
};
