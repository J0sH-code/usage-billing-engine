/**
 * Metering service (MET-001 … MET-010, QTA-001 … QTA-009).
 *
 * One transaction performs the whole write path:
 *   1. claim (tenant_id, idempotency_key) with ON CONFLICT DO NOTHING
 *   2. replay or 409 from the persisted row when the claim loses
 *   3. entitlement check, then conditional counter reservation
 *   4. stored response row
 *   5. COMMIT
 * Any rollback leaves the key unused, so the client may retry (MET-007).
 */

const crypto = require('node:crypto');

const pool = require('../config/database');
const pricing = require('../config/pricing');
const repository = require('../repositories/usage.repository');
const { stableStringify } = require('../lib/stable-json');
const { periodFor, retryAfterSeconds } = require('./period');
const { isEntitled, paymentRequiredMessage } = require('./entitlement');

/**
 * Canonical request payload for hashing (MET-010): the billable fields only,
 * never headers, timestamps or the tenant id.
 */
function canonicalPayload({ type, quantity, tokens }) {
  if (type === 'api_call') {
    return { quantity, type };
  }
  return {
    tokens: {
      cached_input: tokens.cached_input,
      input: tokens.input,
      output: tokens.output,
      reasoning: tokens.reasoning
    },
    type
  };
}

function requestHashFor(input) {
  const canonical = stableStringify(canonicalPayload(input));
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Canonical billable quantity and per-category counters for one event.
 */
function quantitiesFor({ type, quantity, tokens }) {
  if (type === 'api_call') {
    return {
      apiCalls: quantity,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      tokens: 0,
      billableQuantity: quantity
    };
  }

  const input = tokens.input;
  const cached = tokens.cached_input;
  const output = tokens.output;
  const reasoning = tokens.reasoning;
  return {
    apiCalls: 0,
    inputTokens: input,
    cachedInputTokens: cached,
    outputTokens: output,
    reasoningTokens: reasoning,
    tokens: input + cached + output + reasoning,
    billableQuantity: input + cached + output + reasoning
  };
}

function toCount(value) {
  if (value === null || value === undefined) return 0;
  return Number(BigInt(String(value)));
}

function quotaRejection({ billing, quantities, counters, period, now }) {
  const apiUsed = toCount(counters.api_calls_used);
  const tokensUsed = toCount(counters.tokens_used);
  const apiLimit = toCount(billing.api_calls_limit);
  const tokenLimit = toCount(billing.tokens_limit);

  const apiExceeded = quantities.apiCalls > 0 && apiUsed + quantities.apiCalls > apiLimit;
  const tokenExceeded = quantities.tokens > 0 && tokensUsed + quantities.tokens > tokenLimit;

  const quotaType = apiExceeded ? 'api_calls' : 'tokens';
  const quotaLabel = quotaType === 'api_calls' ? 'API call' : 'token';
  const used = quotaType === 'api_calls' ? apiUsed : tokensUsed;
  const limit = quotaType === 'api_calls' ? apiLimit : tokenLimit;
  const requested = quotaType === 'api_calls' ? quantities.apiCalls : quantities.tokens;
  const remaining = Math.max(limit - used, 0);

  return {
    ok: false,
    status: 429,
    code: 'quota_exceeded',
    message: `Monthly ${quotaLabel} quota exceeded: ${used} of ${limit} used, ${requested} requested. Resets ${period.resetsAt}.`,
    details: [{
      quotaType,
      used,
      limit,
      requested,
      remaining,
      resetsAt: period.resetsAt
    }],
    retryAfter: retryAfterSeconds(period.resetsAt, now)
  };
}

function buildResponseBody({ claim, billing, pricingVersion, period, reserved }) {
  const apiCallsUsed = toCount(reserved.api_calls_used);
  const tokensUsed = toCount(reserved.tokens_used);
  const apiCallsLimit = toCount(billing.api_calls_limit);
  const tokenLimit = toCount(billing.tokens_limit);

  return {
    usageEventId: claim.id,
    tenantId: claim.tenant_id,
    type: claim.type,
    quantity: toCount(claim.billable_quantity),
    amountMicros: toCount(claim.amount_micros),
    currency: 'USD',
    pricingVersion: claim.pricing_version || pricingVersion,
    periodStart: period.start,
    periodEnd: period.end,
    quota: {
      apiCalls: {
        used: apiCallsUsed,
        limit: apiCallsLimit,
        remaining: Math.max(apiCallsLimit - apiCallsUsed, 0)
      },
      tokens: {
        used: tokensUsed,
        limit: tokenLimit,
        remaining: Math.max(tokenLimit - tokensUsed, 0)
      }
    },
    recordedAt: new Date(claim.created_at).toISOString()
  };
}

/**
 * Record one billable action.
 *
 * @returns {Promise<{ok: true, status: number, body: object, replayed: boolean}
 *   | {ok: false, status: number, code: string, message: string, details: any, retryAfter?: number}>}
 */
async function recordUsage({ tenantId, type, quantity, tokens, idempotencyKey, now = new Date() }) {
  const period = periodFor(now);
  const requestHash = requestHashFor({ type, quantity, tokens });
  const priced = pricing.priceEvent({ type, quantity, tokens });
  const quantities = quantitiesFor({ type, quantity, tokens });

  const client = await pool.connect();
  let inTransaction = false;

  try {
    await client.query('BEGIN');
    inTransaction = true;

    const claim = await repository.claimEvent(client, {
      tenantId,
      type,
      apiCalls: quantities.apiCalls,
      inputTokens: quantities.inputTokens,
      cachedInputTokens: quantities.cachedInputTokens,
      outputTokens: quantities.outputTokens,
      reasoningTokens: quantities.reasoningTokens,
      billableQuantity: quantities.billableQuantity,
      amountMicros: priced.amountMicros,
      pricingVersion: priced.pricingVersion,
      idempotencyKey,
      requestHash,
      periodStart: period.start
    });

    if (!claim) {
      const stored = await repository.findStoredResponse(client, tenantId, idempotencyKey);
      await client.query('ROLLBACK');
      inTransaction = false;

      if (!stored) {
        throw new Error('Usage event exists without an idempotency record');
      }

      if (stored.request_hash !== requestHash) {
        return {
          ok: false,
          status: 409,
          code: 'idempotency_key_reuse',
          message: 'Idempotency key was already used with a different request payload.',
          details: [{ field: 'Idempotency-Key', issue: 'payload_mismatch' }]
        };
      }

      if (!stored.response_body) {
        throw new Error('Idempotency record exists without a stored response');
      }

      return {
        ok: true,
        status: stored.response_status || 201,
        body: stored.response_body,
        replayed: true
      };
    }

    const billing = await repository.getBillingContext(client, tenantId);
    if (!billing) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return {
        ok: false,
        status: 404,
        code: 'unknown_tenant',
        message: 'Unknown tenant',
        details: null
      };
    }

    if (billing.subscription_plan_code && billing.subscription_plan_code !== billing.tenant_plan_code) {
      console.warn(JSON.stringify({
        level: 'alert',
        event: 'plan_mismatch',
        tenantId,
        tenantPlan: billing.tenant_plan_code,
        subscriptionPlan: billing.subscription_plan_code
      }));
    }

    if (!isEntitled(billing.subscription_status)) {
      await client.query('ROLLBACK');
      inTransaction = false;
      return {
        ok: false,
        status: 402,
        code: 'payment_required',
        message: paymentRequiredMessage(billing.subscription_status),
        details: [{
          quotaType: 'subscription',
          status: billing.subscription_status,
          resetsAt: period.resetsAt
        }]
      };
    }

    const reserved = await repository.reserveQuota(client, {
      tenantId,
      periodStart: period.start,
      apiCallsDelta: quantities.apiCalls,
      tokensDelta: quantities.tokens,
      apiCallsLimit: billing.api_calls_limit,
      tokensLimit: billing.tokens_limit
    });

    if (!reserved) {
      const counters = await repository.getCounter(client, tenantId, period.start);
      await client.query('ROLLBACK');
      inTransaction = false;
      return quotaRejection({ billing, quantities, counters, period, now });
    }

    const responseBody = buildResponseBody({
      claim,
      billing,
      pricingVersion: priced.pricingVersion,
      period,
      reserved
    });

    await repository.insertIdempotencyKey(client, {
      tenantId,
      key: idempotencyKey,
      requestHash,
      usageEventId: claim.id,
      responseStatus: 201,
      responseBody
    });

    await client.query('COMMIT');
    inTransaction = false;

    return { ok: true, status: 201, body: responseBody, replayed: false };
  } catch (error) {
    if (inTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // The original error is the useful one.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

module.exports = {
  recordUsage,
  canonicalPayload,
  requestHashFor,
  quantitiesFor
};
