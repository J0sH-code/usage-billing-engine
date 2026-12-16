/**
 * Usage repository: SQL and row mapping only.
 *
 * Every function receives the transaction client that owns the operation so
 * the claim, quota reservation and idempotency row commit together (MET-007).
 * No function here decides whether a request is allowed.
 */

const EVENT_COLUMNS = `
  id, tenant_id, type, api_calls, input_tokens, cached_input_tokens,
  output_tokens, reasoning_tokens, billable_quantity, amount_micros,
  pricing_version, idempotency_key, request_hash, period_start, created_at
`;

/**
 * Insert the event, claiming (tenant_id, idempotency_key).
 * Returns the claim row, or null when the key already exists.
 */
async function claimEvent(client, {
  tenantId,
  type,
  apiCalls,
  inputTokens,
  cachedInputTokens,
  outputTokens,
  reasoningTokens,
  billableQuantity,
  amountMicros,
  pricingVersion,
  idempotencyKey,
  requestHash,
  periodStart
}) {
  const { rows } = await client.query(
    `INSERT INTO usage_events (
       tenant_id, type, api_calls, input_tokens, cached_input_tokens,
       output_tokens, reasoning_tokens, billable_quantity, amount_micros,
       pricing_version, idempotency_key, request_hash, period_start
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13
     )
     ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
     RETURNING ${EVENT_COLUMNS}`,
    [
      tenantId, type, apiCalls, inputTokens, cachedInputTokens, outputTokens,
      reasoningTokens, billableQuantity, amountMicros, pricingVersion,
      idempotencyKey, requestHash, periodStart
    ]
  );
  return rows[0] || null;
}

/**
 * Read the persisted event and its stored response for a used key.
 */
async function findStoredResponse(client, tenantId, idempotencyKey) {
  const { rows } = await client.query(
    `SELECT e.id, e.tenant_id, e.type, e.billable_quantity, e.amount_micros,
            e.pricing_version, e.request_hash, e.period_start, e.created_at,
            k.response_status, k.response_body
     FROM usage_events e
     LEFT JOIN idempotency_keys k
       ON k.tenant_id = e.tenant_id AND k.key = e.idempotency_key
     WHERE e.tenant_id = $1 AND e.idempotency_key = $2`,
    [tenantId, idempotencyKey]
  );
  return rows[0] || null;
}

/**
 * Plan limits and subscription status, read inside the metering transaction
 * so a concurrent upgrade or payment change is visible (QTA-001, QTA-007).
 */
async function getBillingContext(client, tenantId) {
  const { rows } = await client.query(
    `SELECT t.plan_code AS tenant_plan_code,
            s.plan_code AS subscription_plan_code,
            s.status AS subscription_status,
            p.name AS plan_name, p.api_calls_limit, p.tokens_limit
     FROM tenants t
     LEFT JOIN subscriptions s ON s.tenant_id = t.id
     JOIN plans p ON p.code = COALESCE(s.plan_code, t.plan_code)
     WHERE t.id = $1`,
    [tenantId]
  );
  return rows[0] || null;
}

/**
 * Conditional counter upsert. A returned row proves the requested usage type
 * fits the current plan limit; an unrelated quota dimension with delta = 0
 * does not falsely block the request (QTA-002, QTA-007).
 */
async function reserveQuota(client, {
  tenantId,
  periodStart,
  apiCallsDelta,
  tokensDelta,
  apiCallsLimit,
  tokensLimit
}) {
  const { rows } = await client.query(
    `INSERT INTO tenant_period_usage (tenant_id, period_start, api_calls_used, tokens_used)
     SELECT $1, $2::date, $3::bigint, $4::bigint
     WHERE ($3::bigint = 0 OR $3::bigint <= $5::bigint)
       AND ($4::bigint = 0 OR $4::bigint <= $6::bigint)
     ON CONFLICT (tenant_id, period_start) DO UPDATE
     SET api_calls_used = tenant_period_usage.api_calls_used + EXCLUDED.api_calls_used,
         tokens_used = tenant_period_usage.tokens_used + EXCLUDED.tokens_used,
         updated_at = now()
     WHERE (EXCLUDED.api_calls_used = 0 OR tenant_period_usage.api_calls_used + EXCLUDED.api_calls_used <= $5::bigint)
       AND (EXCLUDED.tokens_used = 0 OR tenant_period_usage.tokens_used + EXCLUDED.tokens_used <= $6::bigint)
     RETURNING api_calls_used, tokens_used`,
    [tenantId, periodStart, apiCallsDelta, tokensDelta, apiCallsLimit, tokensLimit]
  );
  return rows[0] || null;
}

/**
 * Current counters for a period, for explaining a rejection.
 */
async function getCounter(client, tenantId, periodStart) {
  const { rows } = await client.query(
    `SELECT api_calls_used, tokens_used
     FROM tenant_period_usage
     WHERE tenant_id = $1 AND period_start = $2`,
    [tenantId, periodStart]
  );
  return rows[0] || { api_calls_used: 0, tokens_used: 0 };
}

/**
 * Persist the replayed response in the same transaction as the event.
 */
async function insertIdempotencyKey(client, {
  tenantId,
  key,
  requestHash,
  usageEventId,
  responseStatus,
  responseBody
}) {
  await client.query(
    `INSERT INTO idempotency_keys (
       tenant_id, key, request_hash, usage_event_id, response_status, response_body
     ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [tenantId, key, requestHash, usageEventId, responseStatus, JSON.stringify(responseBody)]
  );
}

/**
 * One indexed aggregate for GET /v1/usage (USG-003, USG-008).
 */
async function getUsageSummary(client, tenantId, periodStart) {
  const { rows } = await client.query(
    `SELECT t.id AS tenant_id,
            t.plan_code AS tenant_plan_code,
            s.plan_code AS subscription_plan_code,
            COALESCE(s.plan_code, t.plan_code) AS plan_code,
            p.name AS plan_name,
            p.api_calls_limit,
            p.tokens_limit,
            s.status AS subscription_status,
            s.cancel_at_period_end,
            s.current_period_end,
            COALESCE(u.api_calls_used, 0) AS api_calls_used,
            COALESCE(u.tokens_used, 0) AS tokens_used,
            COALESCE(SUM(e.amount_micros) FILTER (WHERE e.type = 'api_call'), 0) AS api_calls_amount,
            COALESCE(SUM(e.amount_micros) FILTER (WHERE e.type = 'ai_tokens'), 0) AS tokens_amount
     FROM tenants t
     LEFT JOIN subscriptions s ON s.tenant_id = t.id
     JOIN plans p ON p.code = COALESCE(s.plan_code, t.plan_code)
     LEFT JOIN tenant_period_usage u
       ON u.tenant_id = t.id AND u.period_start = $2
     LEFT JOIN usage_events e
       ON e.tenant_id = t.id AND e.period_start = $2
     WHERE t.id = $1
     GROUP BY t.id, t.plan_code, s.plan_code, p.name, p.api_calls_limit, p.tokens_limit,
              s.status, s.cancel_at_period_end, s.current_period_end,
              u.api_calls_used, u.tokens_used`,
    [tenantId, periodStart]
  );
  return rows[0] || null;
}

module.exports = {
  claimEvent,
  findStoredResponse,
  getBillingContext,
  reserveQuota,
  getCounter,
  insertIdempotencyKey,
  getUsageSummary
};
