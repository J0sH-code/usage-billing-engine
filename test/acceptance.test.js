'use strict';

/**
 * Acceptance checks for metering, quota enforcement and usage reporting.
 *
 * These run against a real PostgreSQL database named by TEST_DATABASE_URL and
 * are skipped when it is absent. Each test starts from reset counters, events
 * and subscriptions, so the transcripts are deterministic.
 */

const assert = require('node:assert/strict');
const { test, before, after, beforeEach } = require('node:test');

const helpers = require('./helpers/database');
const httpHelpers = require('./helpers/http');

const enabled = helpers.enabled();

if (enabled) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

const app = enabled ? require('../src/app') : null;
const appPool = enabled ? require('../src/config/database') : null;
const { periodFor, lastClosedPeriod } = require('../src/services/period');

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
  await httpHelpers.stopServer(server);
  await pool.end();
  await appPool.end();
});

beforeEach(async () => {
  if (!enabled) return;
  await helpers.resetUsageState(pool);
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
