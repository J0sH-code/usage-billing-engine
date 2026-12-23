'use strict';

/**
 * Acceptance checks for metering, quota enforcement and usage reporting.
 *
 * These run against a real PostgreSQL database named by TEST_DATABASE_URL and
 * are skipped when it is absent. Each test starts from reset counters, events
 * and subscriptions, so the transcripts are deterministic.
 */

const assert = require('node:assert/strict');
const { test, before, after, beforeEach, afterEach } = require('node:test');

const helpers = require('./helpers/database');
const httpHelpers = require('./helpers/http');

const enabled = helpers.enabled();

if (enabled) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

const app = enabled ? require('../src/app') : null;
const appPool = enabled ? require('../src/config/database') : null;
const { periodFor, lastClosedPeriod, setClock, resetClock } = require('../src/services/period');
const closeJob = require('../scripts/jobs/close-periods');

const FREE = helpers.FREE_TENANT_ID;
const PRO = helpers.PRO_TENANT_ID;

let server;
let pool;

before(async () => {
  if (!enabled) return;
  helpers.prepareDatabase();
  pool = helpers.createPool();
  server = await httpHelpers.startServer(app);
});

after(async () => {
  if (!enabled) return;
  resetClock();
  if (server) await httpHelpers.stopServer(server);
  if (pool) await pool.end();
  if (appPool) await appPool.end();
});

beforeEach(async () => {
  if (!enabled) return;
  resetClock();
  await helpers.resetUsageState(pool);
});

afterEach(() => {
  resetClock();
});

function postUsage(tenantId, idempotencyKey, body, rawBody) {
  const headers = { 'X-Tenant-Id': tenantId };
  if (idempotencyKey !== undefined) headers['Idempotency-Key'] = idempotencyKey;
  return httpHelpers.request(server, 'POST', '/v1/usage', { headers, body, rawBody });
}

function readUsage(tenantId) {
  return httpHelpers.request(server, 'GET', '/v1/usage', { headers: { 'X-Tenant-Id': tenantId } });
}

async function rowCount(table) {
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0].n;
}

async function setCounter(tenantId, apiCalls, tokens, periodStart = periodFor(new Date()).start) {
  await pool.query(
    `INSERT INTO tenant_period_usage (tenant_id, period_start, api_calls_used, tokens_used)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant_id, period_start) DO UPDATE
     SET api_calls_used = EXCLUDED.api_calls_used,
         tokens_used = EXCLUDED.tokens_used,
         updated_at = now()`,
    [tenantId, periodStart, apiCalls, tokens]
  );
}

async function counterFor(tenantId, periodStart = periodFor(new Date()).start) {
  const { rows } = await pool.query(
    `SELECT api_calls_used::text AS api_calls_used, tokens_used::text AS tokens_used
     FROM tenant_period_usage WHERE tenant_id = $1 AND period_start = $2`,
    [tenantId, periodStart]
  );
  if (rows.length === 0) return { api_calls_used: '0', tokens_used: '0' };
  return rows[0];
}

const tokenPayload = {
  type: 'ai_tokens',
  tokens: { input: 1200, cached_input: 800, output: 300, reasoning: 200 }
};

test('PLAT-010: health reports the database as up', { skip: !enabled }, async () => {
  const res = await httpHelpers.request(server, 'GET', '/health');
  assert.equal(res.status, 200);
  assert.equal(res.json.database, 'up');
});

test('MET-001: a missing Idempotency-Key is rejected before any write', { skip: !enabled }, async () => {
  const res = await postUsage(FREE, undefined, { type: 'api_call', quantity: 1 });
  assert.equal(res.status, 400);
  assert.equal(res.json.error.code, 'invalid_idempotency_key');
  assert.equal(await rowCount('usage_events'), 0);
});

test('MET-006: invalid bodies return 422 with field details and write nothing', { skip: !enabled }, async () => {
  const unknownField = await postUsage(FREE, 'invalid-body-0001', {
    type: 'api_call', quantity: 1, planCode: 'pro'
  });
  assert.equal(unknownField.status, 422);
  assert.equal(unknownField.json.error.code, 'validation_failed');
  assert.ok(unknownField.json.error.details.some((d) => d.field === 'planCode'));

  const stringQuantity = await postUsage(FREE, 'invalid-body-0002', { type: 'api_call', quantity: '1' });
  assert.equal(stringQuantity.status, 422);

  const negativeToken = await postUsage(FREE, 'invalid-body-0003', {
    type: 'ai_tokens',
    tokens: { input: -1, cached_input: 0, output: 0, reasoning: 0 }
  });
  assert.equal(negativeToken.status, 422);

  assert.equal(await rowCount('usage_events'), 0);
  assert.equal(await rowCount('tenant_period_usage'), 0);
});

test('MET-005/COST-007: the token example stores 2,500 quantity and 6,750 µ$', { skip: !enabled }, async () => {
  const res = await postUsage(FREE, 'tokens-worked-0001', tokenPayload);
  assert.equal(res.status, 201);
  assert.equal(res.json.quantity, 2500);
  assert.equal(res.json.amountMicros, 6750);
  assert.equal(res.json.pricingVersion, '2026-11-v1');
  assert.deepEqual(res.json.quota.tokens, { used: 2500, limit: 100000, remaining: 97500 });
  assert.deepEqual(res.json.quota.apiCalls, { used: 0, limit: 1000, remaining: 1000 });
  assert.equal(res.json.periodStart, periodFor(new Date()).start);
  assert.ok(res.json.usageEventId);
  assert.ok(res.json.recordedAt);
});

test('MET-002/MET-003: a sequential duplicate returns the stored body verbatim', { skip: !enabled }, async () => {
  const first = await postUsage(FREE, 'replay-key-0001', { type: 'api_call', quantity: 1 });
  const second = await postUsage(FREE, 'replay-key-0001', { type: 'api_call', quantity: 1 });

  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.equal(second.headers['idempotency-replayed'], 'true');
  assert.equal(second.text, first.text);
  assert.equal(await rowCount('usage_events'), 1);
  assert.equal((await counterFor(FREE)).api_calls_used, '1');
});

test('MET-010: reordered JSON keys replay; a changed payload conflicts', { skip: !enabled }, async () => {
  const first = await postUsage(
    FREE,
    'hash-order-key-01',
    undefined,
    '{"type":"ai_tokens","tokens":{"input":1,"cached_input":2,"output":3,"reasoning":4}}'
  );
  assert.equal(first.status, 201);

  const reordered = await postUsage(
    FREE,
    'hash-order-key-01',
    undefined,
    '{"tokens":{"reasoning":4,"output":3,"cached_input":2,"input":1},"type":"ai_tokens"}'
  );
  assert.equal(reordered.status, 201);
  assert.equal(reordered.headers['idempotency-replayed'], 'true');
  assert.equal(reordered.text, first.text);

  const changed = await postUsage(
    FREE,
    'hash-order-key-01',
    undefined,
    '{"type":"ai_tokens","tokens":{"input":2,"cached_input":2,"output":3,"reasoning":4}}'
  );
  assert.equal(changed.status, 409);
  assert.equal(changed.json.error.code, 'idempotency_key_reuse');
  assert.equal(await rowCount('usage_events'), 1);
});

test('MET-004: key reuse with a different quantity returns 409 and keeps one event', { skip: !enabled }, async () => {
  const first = await postUsage(FREE, 'reuse-key-0001', { type: 'api_call', quantity: 1 });
  const second = await postUsage(FREE, 'reuse-key-0001', { type: 'api_call', quantity: 2 });

  assert.equal(first.status, 201);
  assert.equal(second.status, 409);
  assert.equal(second.json.error.code, 'idempotency_key_reuse');
  assert.equal(await rowCount('usage_events'), 1);
  assert.equal((await counterFor(FREE)).api_calls_used, '1');
});

test('MET-008: the same literal key is independent per tenant', { skip: !enabled }, async () => {
  const free = await postUsage(FREE, 'k-12345678', { type: 'api_call', quantity: 1 });
  const pro = await postUsage(PRO, 'k-12345678', { type: 'api_call', quantity: 1 });

  assert.equal(free.status, 201);
  assert.equal(pro.status, 201);
  assert.notEqual(free.json.usageEventId, pro.json.usageEventId);
  assert.equal(await rowCount('usage_events'), 2);
});

test('MET-002: concurrent duplicates produce one event and one response body', { skip: !enabled }, async () => {
  const responses = await Promise.all(
    Array.from({ length: 6 }, () => postUsage(FREE, 'concurrent-key-01', { type: 'api_call', quantity: 1 }))
  );

  for (const response of responses) {
    assert.equal(response.status, 201);
    assert.equal(response.text, responses[0].text);
  }
  assert.equal(await rowCount('usage_events'), 1);
  assert.equal(responses.filter((r) => r.headers['idempotency-replayed'] === 'true').length, 5);
});

test('QTA-002: 999 + 1 is allowed; the next call is 429 with Retry-After', { skip: !enabled }, async () => {
  await setCounter(FREE, 999, 0);

  const allowed = await postUsage(FREE, 'boundary-allow-0001', { type: 'api_call', quantity: 1 });
  assert.equal(allowed.status, 201);
  assert.deepEqual(allowed.json.quota.apiCalls, { used: 1000, limit: 1000, remaining: 0 });

  const rejected = await postUsage(FREE, 'boundary-reject-0001', { type: 'api_call', quantity: 1 });
  assert.equal(rejected.status, 429);
  assert.equal(rejected.json.error.code, 'quota_exceeded');
  assert.equal(rejected.json.error.details[0].quotaType, 'api_calls');
  assert.equal(rejected.json.error.details[0].used, 1000);
  assert.equal(rejected.json.error.details[0].limit, 1000);
  assert.equal(rejected.json.error.details[0].requested, 1);
  assert.equal(rejected.json.error.details[0].remaining, 0);
  assert.ok(Number(rejected.headers['retry-after']) > 0);
  assert.match(rejected.json.error.message, /1000 of 1000 used, 1 requested/);

  assert.equal(await rowCount('usage_events'), 1);
  assert.equal((await counterFor(FREE)).api_calls_used, '1000');
});

test('QTA-002/QTA-009: an oversized token request is rejected in full', { skip: !enabled }, async () => {
  await setCounter(FREE, 0, 99000);

  const rejected = await postUsage(FREE, 'tokens-over-limit-01', tokenPayload);
  assert.equal(rejected.status, 429);
  assert.equal(rejected.json.error.details[0].quotaType, 'tokens');
  assert.equal(rejected.json.error.details[0].remaining, 1000);

  assert.equal(await rowCount('usage_events'), 0);
  assert.deepEqual(await counterFor(FREE), { api_calls_used: '0', tokens_used: '99000' });
});

test('QTA-004: a past_due subscription returns 402 before quota math', { skip: !enabled }, async () => {
  await pool.query(`UPDATE subscriptions SET status = 'past_due' WHERE tenant_id = $1`, [PRO]);

  const rejected = await postUsage(PRO, 'past-due-key-0001', { type: 'api_call', quantity: 1 });
  assert.equal(rejected.status, 402);
  assert.equal(rejected.json.error.code, 'payment_required');
  assert.equal(rejected.json.error.details[0].quotaType, 'subscription');
  assert.equal(await rowCount('usage_events'), 0);
  assert.deepEqual(await counterFor(PRO), { api_calls_used: '0', tokens_used: '0' });

  const read = await readUsage(PRO);
  assert.equal(read.status, 200);
  assert.equal(read.json.subscription.status, 'past_due');
});

test('MET-007/QTA-007: a quota-rejected key is reusable after an upgrade', { skip: !enabled }, async () => {
  await setCounter(FREE, 1000, 0);

  const rejected = await postUsage(FREE, 'retry-after-reject-01', { type: 'api_call', quantity: 1 });
  assert.equal(rejected.status, 429);

  await pool.query(`UPDATE tenants SET plan_code = 'pro' WHERE id = $1`, [FREE]);

  const retried = await postUsage(FREE, 'retry-after-reject-01', { type: 'api_call', quantity: 1 });
  assert.equal(retried.status, 201);
  assert.deepEqual(retried.json.quota.apiCalls, { used: 1001, limit: 50000, remaining: 48999 });
  assert.equal(await rowCount('usage_events'), 1);
});

test('USG-006: a period query parameter is ignored, not honored', { skip: !enabled }, async () => {
  const res = await httpHelpers.request(server, 'GET', '/v1/usage?period=2026-01', {
    headers: { 'X-Tenant-Id': FREE }
  });

  assert.equal(res.status, 200);
  assert.equal(res.json.period.start, periodFor(new Date()).start);
});

test('USG-001/USG-007/COST-006: totals match stored events and the plan limits', { skip: !enabled }, async () => {
  await postUsage(FREE, 'report-api-key-01', { type: 'api_call', quantity: 1 });
  await postUsage(FREE, 'report-token-key-01', tokenPayload);

  const res = await readUsage(FREE);
  assert.equal(res.status, 200);

  const period = periodFor(new Date());
  assert.equal(res.json.period.start, period.start);
  assert.equal(res.json.period.end, period.end);
  assert.equal(res.json.period.resetsAt, period.resetsAt);
  assert.deepEqual(res.json.usage.apiCalls, { used: 1, limit: 1000, remaining: 999, amountMicros: 200 });
  assert.deepEqual(res.json.usage.tokens, { used: 2500, limit: 100000, remaining: 97500, amountMicros: 6750 });
  assert.equal(res.json.totalAmountMicros, 6950);
  assert.equal(res.json.currency, 'USD');
  assert.equal(res.json.pricingVersion, '2026-11-v1');
  assert.equal(res.json.plan.code, 'free');
  assert.equal(res.json.subscription.status, 'active');
  assert.equal(res.json.subscription.currentPeriodEnd, null);
});

test('USG-007: total equals the sum of event amounts for the period', { skip: !enabled }, async () => {
  await postUsage(FREE, 'sum-api-key-0001', { type: 'api_call', quantity: 3 });
  await postUsage(FREE, 'sum-token-key-01', tokenPayload);

  const { rows } = await pool.query(
    `SELECT COALESCE(SUM(amount_micros), 0)::text AS total FROM usage_events
     WHERE tenant_id = $1 AND period_start = $2`,
    [FREE, periodFor(new Date()).start]
  );
  const res = await readUsage(FREE);
  assert.equal(String(res.json.totalAmountMicros), rows[0].total);
});

test('TEN-006: the subscription plan wins a deliberate mismatch', { skip: !enabled }, async () => {
  await pool.query(`UPDATE subscriptions SET plan_code = 'free' WHERE tenant_id = $1`, [PRO]);

  const res = await readUsage(PRO);
  assert.equal(res.status, 200);
  assert.equal(res.json.plan.code, 'free');
  assert.equal(res.json.usage.apiCalls.limit, 1000);

  const post = await postUsage(PRO, 'mismatch-plan-key-01', { type: 'api_call', quantity: 1 });
  assert.equal(post.status, 201);
  assert.equal(post.json.quota.apiCalls.limit, 1000);
});

test('TEN-002: one tenant cannot read another tenant\'s usage', { skip: !enabled }, async () => {
  await postUsage(FREE, 'isolation-key-0001', { type: 'api_call', quantity: 2 });

  const other = await readUsage(PRO);
  assert.equal(other.status, 200);
  assert.deepEqual(other.json.usage.apiCalls, { used: 0, limit: 50000, remaining: 50000, amountMicros: 0 });
  assert.equal(other.json.totalAmountMicros, 0);
  assert.equal(other.json.plan.code, 'pro');
});

test('TEN-007: the seed is idempotent', { skip: !enabled }, async () => {
  helpers.runScript('scripts/seed.js');
  helpers.runScript('scripts/seed.js');

  const plans = await pool.query('SELECT count(*)::int AS n FROM plans');
  const tenants = await pool.query('SELECT count(*)::int AS n FROM tenants');
  assert.equal(plans.rows[0].n, 2);
  assert.equal(tenants.rows[0].n, 2);
});

test('TEN-002/QTA-003: tenant header failures use the documented codes', { skip: !enabled }, async () => {
  const missing = await httpHelpers.request(server, 'GET', '/v1/usage');
  assert.equal(missing.status, 400);
  assert.equal(missing.json.error.code, 'tenant_required');

  const malformed = await httpHelpers.request(server, 'GET', '/v1/usage', {
    headers: { 'X-Tenant-Id': 'not-a-uuid' }
  });
  assert.equal(malformed.status, 404);
  assert.equal(malformed.json.error.code, 'unknown_tenant');

  const unknown = await httpHelpers.request(server, 'GET', '/v1/usage', {
    headers: { 'X-Tenant-Id': '33333333-3333-4333-8333-333333333333' }
  });
  assert.equal(unknown.status, 404);
  assert.equal(unknown.json.error.code, 'unknown_tenant');
});

test('USG-004: the close job is re-runnable and writes one snapshot', { skip: !enabled }, async () => {
  const period = lastClosedPeriod(new Date());

  await pool.query(
    `INSERT INTO usage_events (
       tenant_id, type, api_calls, billable_quantity, amount_micros,
       pricing_version, idempotency_key, request_hash, period_start
     ) VALUES ($1, 'api_call', 1, 1, 200, '2026-11-v1', 'close-job-key-01', 'hash', $2)`,
    [FREE, period.start]
  );
  await setCounter(FREE, 1, 0, period.start);

  helpers.runScript('scripts/jobs/close-periods.js');
  helpers.runScript('scripts/jobs/close-periods.js');

  const { rows } = await pool.query(
    `SELECT count(*)::int AS n, min(total_amount_micros)::text AS total
     FROM usage_period_snapshots WHERE period_start = $1`,
    [period.start]
  );
  assert.equal(rows[0].n, 1);
  assert.equal(rows[0].total, '200');
});

test('QTA-002 (ADR-0004): 6 concurrent distinct requests at 999/1000 allow exactly one', { skip: !enabled }, async () => {
  await setCounter(FREE, 999, 0);

  const responses = await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      postUsage(FREE, `concurrent-boundary-00${i}`, { type: 'api_call', quantity: 1 })
    )
  );
  const statuses = responses.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 429, 429, 429, 429, 429]);
  assert.equal(await rowCount('usage_events'), 1);
  assert.equal((await counterFor(FREE)).api_calls_used, '1000');
});

test('QTA-003/QTA-006/QTA-007: downgraded tenant over one quota is not falsely blocked on the other', { skip: !enabled }, async () => {
  // Tenant downgraded from Pro -> Free with 1,500 API calls used and 0 tokens used.
  await setCounter(FREE, 1500, 0);

  const tokenOk = await postUsage(FREE, 'downgrade-token-ok-01', {
    type: 'ai_tokens',
    tokens: { input: 100, cached_input: 0, output: 0, reasoning: 0 }
  });
  assert.equal(tokenOk.status, 201);
  assert.equal(tokenOk.json.quota.tokens.used, 100);
  assert.equal(tokenOk.json.quota.apiCalls.remaining, 0);

  const apiBlocked = await postUsage(FREE, 'downgrade-api-block-1', { type: 'api_call', quantity: 1 });
  assert.equal(apiBlocked.status, 429);
  assert.equal(apiBlocked.json.error.details[0].quotaType, 'api_calls');
  assert.equal(apiBlocked.json.error.details[0].used, 1500);
  assert.equal(apiBlocked.json.error.details[0].requested, 1);
  assert.equal(apiBlocked.json.error.details[0].remaining, 0);

  // Reverse: over token limit (150,000), under API calls limit (0).
  await helpers.resetUsageState(pool);
  await setCounter(FREE, 0, 150000);

  const apiOk = await postUsage(FREE, 'downgrade-api-ok-0001', { type: 'api_call', quantity: 1 });
  assert.equal(apiOk.status, 201);
  assert.equal(apiOk.json.quota.apiCalls.used, 1);

  const tokenBlocked = await postUsage(FREE, 'downgrade-tok-block-1', tokenPayload);
  assert.equal(tokenBlocked.status, 429);
  assert.equal(tokenBlocked.json.error.details[0].quotaType, 'tokens');
  assert.equal(tokenBlocked.json.error.details[0].used, 150000);
  assert.equal(tokenBlocked.json.error.details[0].requested, 2500);
});

test('MET-003: replay after a plan upgrade returns the original Free response byte-for-byte', { skip: !enabled }, async () => {
  const first = await postUsage(FREE, 'upgrade-replay-key-01', { type: 'api_call', quantity: 1 });
  assert.equal(first.status, 201);
  assert.equal(first.json.quota.apiCalls.limit, 1000);

  await pool.query(`UPDATE tenants SET plan_code = 'pro' WHERE id = $1`, [FREE]);

  const replay = await postUsage(FREE, 'upgrade-replay-key-01', { type: 'api_call', quantity: 1 });
  assert.equal(replay.status, 201);
  assert.equal(replay.headers['idempotency-replayed'], 'true');
  assert.equal(replay.text, first.text);
});

test('PLAT-002: malformed JSON returns 400 malformed_json and echoes X-Request-Id', { skip: !enabled }, async () => {
  const res = await httpHelpers.request(server, 'POST', '/v1/usage', {
    headers: {
      'X-Tenant-Id': FREE,
      'Idempotency-Key': 'malformed-json-0001',
      'X-Request-Id': 'req-boundary-400'
    },
    rawBody: '{bad json'
  });
  assert.equal(res.status, 400);
  assert.equal(res.headers['x-request-id'], 'req-boundary-400');
  assert.equal(res.json.error.code, 'malformed_json');
  assert.equal(res.json.error.requestId, 'req-boundary-400');
});

test('USG-004/TEN-006/PLAT-003: close job deduplicates multi-event tenants, honors subscription plan, and retries + alerts on failure', { skip: !enabled }, async () => {
  const period = lastClosedPeriod(new Date());
  await pool.query(`UPDATE subscriptions SET plan_code = 'free' WHERE tenant_id = $1`, [PRO]);

  for (let i = 1; i <= 3; i += 1) {
    await pool.query(
      `INSERT INTO usage_events (
         tenant_id, type, api_calls, billable_quantity, amount_micros,
         pricing_version, idempotency_key, request_hash, period_start
       ) VALUES ($1, 'api_call', 1, 1, 200, '2026-11-v1', $2, 'hash', $3)`,
      [PRO, `close-multi-key-${i}`, period.start]
    );
  }
  await setCounter(PRO, 3, 0, period.start);

  const summary = await closeJob.run(new Date(), {
    dbPool: pool,
    logger: { log: () => {}, error: () => {} }
  });
  assert.equal(summary.tenants, 1);
  assert.equal(summary.failures, 0);

  const { rows } = await pool.query(
    `SELECT plan_code, api_calls_used::text, total_amount_micros::text
     FROM usage_period_snapshots WHERE tenant_id = $1 AND period_start = $2`,
    [PRO, period.start]
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].plan_code, 'free');
  assert.equal(rows[0].api_calls_used, '3');
  assert.equal(rows[0].total_amount_micros, '600');

  // Fault-injected failure: must try 4 times (3 backoff sleeps) and emit alert.
  let attempts = 0;
  const sleeps = [];
  const errors = [];
  const failedSummary = await closeJob.run(new Date(), {
    dbPool: pool,
    baseDelaysMs: [250, 1000, 4000],
    sleepFn: async (ms) => { sleeps.push(ms); },
    closeTenantFn: async () => {
      attempts += 1;
      throw new Error('simulated snapshot failure');
    },
    logger: { log: () => {}, error: (line) => errors.push(line) }
  });
  assert.equal(attempts, 4);
  assert.equal(sleeps.length, 3);
  assert.equal(failedSummary.failures, 1);
  assert.equal(errors.length, 1);
  const parsedAlert = JSON.parse(errors[0]);
  assert.equal(parsedAlert.level, 'alert');
  assert.equal(parsedAlert.job, 'close-periods');
  assert.equal(parsedAlert.tenantId, PRO);
});

test('COST-005: stored historical event amounts are summed verbatim and never re-priced on read', { skip: !enabled }, async () => {
  const period = periodFor(new Date());

  // Seed an earlier-version event priced at a historical rate (9,999 µ$ for 1 API call).
  await pool.query(
    `INSERT INTO usage_events (
       tenant_id, type, api_calls, billable_quantity, amount_micros,
       pricing_version, idempotency_key, request_hash, period_start
     ) VALUES ($1, 'api_call', 1, 1, 9999, '2025-01-v0', 'hist-rate-key-01', 'hist-hash', $2)`,
    [FREE, period.start]
  );
  await setCounter(FREE, 1, 0, period.start);

  // Record a new event under the current pinned pricing version (2026-11-v1 -> 200 µ$).
  const fresh = await postUsage(FREE, 'curr-rate-key-01', { type: 'api_call', quantity: 1 });
  assert.equal(fresh.status, 201);
  assert.equal(fresh.json.amountMicros, 200);
  assert.equal(fresh.json.pricingVersion, '2026-11-v1');

  // GET /v1/usage must sum stored amounts (9,999 + 200 = 10,199 µ$), never recompute 2 * 200 = 400.
  const summary = await readUsage(FREE);
  assert.equal(summary.status, 200);
  assert.equal(summary.json.usage.apiCalls.used, 2);
  assert.equal(summary.json.usage.apiCalls.amountMicros, 10199);
  assert.equal(summary.json.totalAmountMicros, 10199);
  assert.equal(summary.json.pricingVersion, '2026-11-v1');

  // Verify stored historical row kept its own version and amount untouched.
  const { rows } = await pool.query(
    `SELECT pricing_version, amount_micros::text AS amount_micros
     FROM usage_events
     WHERE idempotency_key = 'hist-rate-key-01'`
  );
  assert.equal(rows[0].pricing_version, '2025-01-v0');
  assert.equal(rows[0].amount_micros, '9999');
});

test('USG-003: concurrent ingestion and reads never mix counter and amount snapshots', { skip: !enabled }, async () => {
  const writes = Array.from({ length: 10 }, (_, i) =>
    postUsage(PRO, `race-write-key-${String(i).padStart(2, '0')}`, { type: 'api_call', quantity: 1 })
  );
  const reads = Array.from({ length: 10 }, () => readUsage(PRO));

  const [writeResults, readResults] = await Promise.all([
    Promise.all(writes),
    Promise.all(reads)
  ]);

  for (const res of writeResults) {
    assert.equal(res.status, 201);
  }

  for (const res of readResults) {
    assert.equal(res.status, 200);
    const { apiCalls, tokens } = res.json.usage;
    // Single-statement MVCC snapshot: counter and monetary sum must always match 1:1.
    assert.equal(apiCalls.amountMicros, apiCalls.used * 200);
    assert.equal(apiCalls.remaining, Math.max(apiCalls.limit - apiCalls.used, 0));
    assert.equal(res.json.totalAmountMicros, apiCalls.amountMicros + tokens.amountMicros);
  }

  const finalRead = await readUsage(PRO);
  assert.equal(finalRead.status, 200);
  assert.equal(finalRead.json.usage.apiCalls.used, 10);
  assert.equal(finalRead.json.usage.apiCalls.amountMicros, 2000);
  assert.equal(finalRead.json.totalAmountMicros, 2000);
});

test('QTA-005/USG-005: HTTP rollover at 2026-12-01T00:00:00Z resets counters and keeps previous month intact', { skip: !enabled }, async () => {
  // End of November 2026 (1 second before rollover).
  setClock(() => new Date('2026-11-30T23:59:59.000Z'));
  await setCounter(FREE, 999, 0, '2026-11-01');

  const lastNov = await postUsage(FREE, 'nov-boundary-key-01', { type: 'api_call', quantity: 1 });
  assert.equal(lastNov.status, 201);
  assert.equal(lastNov.json.periodStart, '2026-11-01');
  assert.equal(lastNov.json.quota.apiCalls.used, 1000);

  const novBlocked = await postUsage(FREE, 'nov-blocked-key-01', { type: 'api_call', quantity: 1 });
  assert.equal(novBlocked.status, 429);
  assert.equal(Number(novBlocked.headers['retry-after']), 1);

  const novRead = await readUsage(FREE);
  assert.equal(novRead.status, 200);
  assert.equal(novRead.json.period.start, '2026-11-01');
  assert.equal(novRead.json.period.end, '2026-12-01');
  assert.equal(novRead.json.usage.apiCalls.used, 1000);

  // Exact first instant of December 2026 -> fresh zeroed period.
  setClock(() => new Date('2026-12-01T00:00:00.000Z'));

  const decReadBefore = await readUsage(FREE);
  assert.equal(decReadBefore.status, 200);
  assert.equal(decReadBefore.json.period.start, '2026-12-01');
  assert.equal(decReadBefore.json.period.end, '2027-01-01');
  assert.equal(decReadBefore.json.usage.apiCalls.used, 0);
  assert.equal(decReadBefore.json.usage.apiCalls.remaining, 1000);
  assert.equal(decReadBefore.json.totalAmountMicros, 0);

  const firstDec = await postUsage(FREE, 'dec-first-key-0001', { type: 'api_call', quantity: 1 });
  assert.equal(firstDec.status, 201);
  assert.equal(firstDec.json.periodStart, '2026-12-01');
  assert.equal(firstDec.json.periodEnd, '2027-01-01');
  assert.equal(firstDec.json.quota.apiCalls.used, 1);
  assert.equal(firstDec.json.quota.apiCalls.remaining, 999);

  // Confirm November counter row is completely untouched alongside December's new row.
  assert.deepEqual(await counterFor(FREE, '2026-11-01'), { api_calls_used: '1000', tokens_used: '0' });
  assert.deepEqual(await counterFor(FREE, '2026-12-01'), { api_calls_used: '1', tokens_used: '0' });
});
