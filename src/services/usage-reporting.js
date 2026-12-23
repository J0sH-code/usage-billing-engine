/**
 * Usage reporting service (USG-001 … USG-008).
 *
 * The read path never writes, never re-prices and never loads individual
 * events: one aggregate query returns counters, limits, subscription state and
 * per-type event totals for the current UTC month.
 */

const pool = require('../config/database');
const pricing = require('../config/pricing');
const repository = require('../repositories/usage.repository');
const { currentTime, periodFor } = require('./period');
const { effectiveStatus } = require('./entitlement');

function toBigInt(value) {
  if (value === null || value === undefined) return 0n;
  return BigInt(String(value));
}

function toCount(value) {
  return pricing.toSafeInteger(toBigInt(value));
}

async function getUsage({ tenantId, now = currentTime() }) {
  const period = periodFor(now);
  const client = await pool.connect();

  try {
    const row = await repository.getUsageSummary(client, tenantId, period.start);

    if (!row) {
      return {
        ok: false,
        status: 404,
        code: 'unknown_tenant',
        message: 'Unknown tenant',
        details: null
      };
    }

    const apiCallsUsed = toCount(row.api_calls_used);
    const tokensUsed = toCount(row.tokens_used);
    const apiCallsLimit = toCount(row.api_calls_limit);
    const tokensLimit = toCount(row.tokens_limit);
    const apiCallsAmountBig = toBigInt(row.api_calls_amount);
    const tokensAmountBig = toBigInt(row.tokens_amount);
    const apiCallsAmount = pricing.toSafeInteger(apiCallsAmountBig);
    const tokensAmount = pricing.toSafeInteger(tokensAmountBig);
    const totalAmountMicros = pricing.toSafeInteger(apiCallsAmountBig + tokensAmountBig);

    return {
      ok: true,
      status: 200,
      body: {
        tenantId: row.tenant_id,
        plan: { code: row.plan_code, name: row.plan_name },
        subscription: {
          status: effectiveStatus(row.subscription_status),
          cancelAtPeriodEnd: row.cancel_at_period_end === true,
          currentPeriodEnd: row.current_period_end
            ? new Date(row.current_period_end).toISOString()
            : null
        },
        period: {
          start: period.start,
          end: period.end,
          resetsAt: period.resetsAt
        },
        usage: {
          apiCalls: {
            used: apiCallsUsed,
            limit: apiCallsLimit,
            remaining: Math.max(apiCallsLimit - apiCallsUsed, 0),
            amountMicros: apiCallsAmount
          },
          tokens: {
            used: tokensUsed,
            limit: tokensLimit,
            remaining: Math.max(tokensLimit - tokensUsed, 0),
            amountMicros: tokensAmount
          }
        },
        totalAmountMicros,
        currency: 'USD',
        pricingVersion: pricing.PRICING_VERSION,
        asOf: new Date(now).toISOString()
      }
    };
  } finally {
    client.release();
  }
}

module.exports = { getUsage };
