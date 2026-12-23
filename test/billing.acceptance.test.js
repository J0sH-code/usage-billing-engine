'use strict';

/**
 * Stripe billing & webhook acceptance tests (BILL-001 … BILL-012, PROBE 3 & 4).
 *
 * Uses the real official Stripe Node SDK (`stripe`) configured with pinned
 * API version `2023-10-16` and an in-process `Stripe.HttpClient` transport
 * backed by OpenAPI-shaped test fixtures, plus real HMAC-SHA256 webhook
 * signature generation and verification over raw HTTP bytes. Zero network calls.
 */

const assert = require('node:assert/strict');
const { test, before, after, beforeEach, afterEach } = require('node:test');

const helpers = require('./helpers/database');
const httpHelpers = require('./helpers/http');
const stripeFixtures = require('./fixtures/stripe');
const { createMockStripeHarness } = require('./helpers/stripe-mock');

const enabled = helpers.enabled();

if (enabled) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

const app = enabled ? require('../src/app') : null;
const appPool = enabled ? require('../src/config/database') : null;
const stripeConfig = require('../src/config/stripe');
const stripeEventsService = require('../src/services/stripe-events.service');

const FREE = helpers.FREE_TENANT_ID;
const PRO = helpers.PRO_TENANT_ID;

let server;
let pool;
let harness;

function installStripeHarness(options = {}) {
  harness = createMockStripeHarness(options);
  stripeConfig.setStripeTestOverrides({
    secretKey: harness.secretKey,
    httpClient: harness.httpClient,
    webhookSecret: harness.webhookSecret,
    priceIdPro: harness.priceIdPro
  });
  return harness;
}

function sendSignedWebhook(eventObj, { secret = harness.webhookSecret, signatureOverride } = {}) {
  const { payload, signature: generatedSig } = harness.signWebhookPayload(eventObj, { secret });
  const signature = signatureOverride !== undefined ? signatureOverride : generatedSig;

  const headers = {};
  if (signature !== null) {
    headers['Stripe-Signature'] = signature;
  }

  return httpHelpers.request(server, 'POST', '/webhooks/stripe', {
    headers,
    rawBody: payload
  });
}

function readUsage(tenantId) {
  return httpHelpers.request(server, 'GET', '/v1/usage', {
    headers: { 'X-Tenant-Id': tenantId }
  });
}

function postUsage(tenantId, key, body) {
  return httpHelpers.request(server, 'POST', '/v1/usage', {
    headers: { 'X-Tenant-Id': tenantId, 'Idempotency-Key': key },
    body
  });
}

before(async () => {
  if (!enabled) return;
  helpers.prepareDatabase();
  pool = helpers.createPool();
  server = await httpHelpers.startServer(app);
});

after(async () => {
  if (!enabled) return;
  stripeConfig.resetStripeTestOverrides();
  stripeEventsService.resetWebhookTestHook();
  if (server) await httpHelpers.stopServer(server);
  if (pool) await pool.end();
  if (appPool) await appPool.end();
});

beforeEach(async () => {
  if (!enabled) return;
  await helpers.resetUsageState(pool);
  stripeEventsService.resetWebhookTestHook();
  installStripeHarness();
});

afterEach(() => {
  stripeConfig.resetStripeTestOverrides();
  stripeEventsService.resetWebhookTestHook();
});

test('BILL-010: missing Stripe config returns 503 on checkout and webhook without network calls', { skip: !enabled }, async () => {
  stripeConfig.setStripeTestOverrides({ client: null, webhookSecret: null, priceIdPro: null });

  const checkout = await httpHelpers.request(server, 'POST', '/v1/billing/checkout', {
    headers: { 'X-Tenant-Id': FREE },
    body: {
      planCode: 'pro',
      successUrl: 'http://localhost:3000/billing/success',
      cancelUrl: 'http://localhost:3000/billing/cancel'
    }
  });
  assert.equal(checkout.status, 503);
  assert.equal(checkout.json.error.code, 'billing_not_configured');
  assert.equal(harness.httpClient.requests.length, 0);

  const webhook = await sendSignedWebhook(
    stripeFixtures.checkoutCompletedEvent({ eventId: 'evt_unconfigured_1', tenantId: FREE })
  );
  assert.equal(webhook.status, 503);
  assert.equal(webhook.json.error.code, 'billing_not_configured');
});

test('BILL-009: external redirect URL returns 400 before any Stripe call', { skip: !enabled }, async () => {
  const res = await httpHelpers.request(server, 'POST', '/v1/billing/checkout', {
    headers: { 'X-Tenant-Id': FREE },
    body: {
      planCode: 'pro',
      successUrl: 'https://example.org/success',
      cancelUrl: 'http://localhost:3000/cancel'
    }
  });
  assert.equal(res.status, 400);
  assert.equal(res.json.error.code, 'invalid_redirect_url');
  assert.equal(harness.httpClient.requests.length, 0);
});

test('BILL-001/BILL-002: checkout runs real Stripe SDK with pinned API version, returns test URL, and leaves tenant on Free', { skip: !enabled }, async () => {
  const freeAttempt = await httpHelpers.request(server, 'POST', '/v1/billing/checkout', {
    headers: { 'X-Tenant-Id': FREE },
    body: {
      planCode: 'free',
      successUrl: 'http://localhost:3000/s',
      cancelUrl: 'http://localhost:3000/c'
    }
  });
  assert.equal(freeAttempt.status, 422);
  assert.equal(freeAttempt.json.error.details[0].issue, 'not_purchasable');

  const unknownPlan = await httpHelpers.request(server, 'POST', '/v1/billing/checkout', {
    headers: { 'X-Tenant-Id': FREE },
    body: {
      planCode: 'enterprise',
      successUrl: 'http://localhost:3000/s',
      cancelUrl: 'http://localhost:3000/c'
    }
  });
  assert.equal(unknownPlan.status, 404);
  assert.equal(unknownPlan.json.error.code, 'unknown_plan');

  const checkout = await httpHelpers.request(server, 'POST', '/v1/billing/checkout', {
    headers: { 'X-Tenant-Id': FREE },
    body: {
      planCode: 'pro',
      successUrl: 'http://localhost:3000/billing/success',
      cancelUrl: 'http://localhost:3000/billing/cancel'
    }
  });
  assert.equal(checkout.status, 200);
  assert.equal(checkout.json.sessionId, 'cs_test_session_0001');
  assert.match(checkout.json.checkoutUrl, /^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/);
  assert.ok(checkout.json.expiresAt);

  // Verify real Stripe Node SDK outbound HTTP contract (headers + form params).
  const checkoutReqs = harness.httpClient.getRequests('POST', '/v1/checkout/sessions');
  assert.equal(checkoutReqs.length, 1);
  assert.equal(checkoutReqs[0].headers['Stripe-Version'], stripeConfig.STRIPE_API_VERSION);
  assert.equal(checkoutReqs[0].headers.Authorization, `Bearer ${harness.secretKey}`);
  assert.equal(checkoutReqs[0].params.mode, 'subscription');
  assert.equal(checkoutReqs[0].params.client_reference_id, FREE);
  assert.equal(checkoutReqs[0].params['metadata[tenant_id]'], FREE);
  assert.equal(checkoutReqs[0].params['metadata[plan_code]'], 'pro');
  assert.equal(checkoutReqs[0].params['line_items[0][price]'], harness.priceIdPro);
  assert.equal(checkoutReqs[0].params['subscription_data[metadata][tenant_id]'], FREE);

  const customerCreateReqs = harness.httpClient.getRequests('POST', '/v1/customers');
  assert.equal(customerCreateReqs.length, 1);
  assert.equal(customerCreateReqs[0].params['metadata[tenant_id]'], FREE);

  // BILL-002: tenant remains Free with no subscription row until webhook arrives.
  const usage = await readUsage(FREE);
  assert.equal(usage.status, 200);
  assert.equal(usage.json.plan.code, 'free');
  assert.equal(usage.json.subscription.status, 'active');
  const { rows: subRows } = await pool.query('SELECT * FROM subscriptions WHERE tenant_id = $1', [FREE]);
  assert.equal(subRows.length, 0);
});

test('BILL-001: checkout reuses existing Stripe customer found via SDK customers.list without creating a duplicate', { skip: !enabled }, async () => {
  const { rows } = await pool.query('SELECT email FROM tenants WHERE id = $1', [FREE]);
  installStripeHarness({
    existingCustomers: [
      { id: 'cus_test_existing_42', email: rows[0].email, name: 'Demo Free Co' }
    ]
  });

  const checkout = await httpHelpers.request(server, 'POST', '/v1/billing/checkout', {
    headers: { 'X-Tenant-Id': FREE },
    body: {
      planCode: 'pro',
      successUrl: 'http://localhost:3000/billing/success',
      cancelUrl: 'http://localhost:3000/billing/cancel'
    }
  });
  assert.equal(checkout.status, 200);
  assert.equal(harness.httpClient.getRequests('POST', '/v1/customers').length, 0);
  const sessionReq = harness.httpClient.getRequests('POST', '/v1/checkout/sessions')[0];
  assert.equal(sessionReq.params.customer, 'cus_test_existing_42');
});

test('BILL-003 (PROBE 4): forged or missing webhook signature returns 400 and writes nothing', { skip: !enabled }, async () => {
  const event = stripeFixtures.checkoutCompletedEvent({
    eventId: 'evt_forged_0001',
    customerId: 'cus_forged',
    subscriptionId: 'sub_forged',
    tenantId: FREE
  });

  const forged = await sendSignedWebhook(event, { signatureOverride: 't=123456,v1=deadbeef' });
  assert.equal(forged.status, 400);
  assert.equal(forged.json.error.code, 'invalid_signature');

  const missing = await sendSignedWebhook(event, { signatureOverride: null });
  assert.equal(missing.status, 400);
  assert.equal(missing.json.error.code, 'invalid_signature');

  const { rows: evRows } = await pool.query('SELECT count(*)::int AS n FROM stripe_events');
  assert.equal(evRows[0].n, 0);

  const usage = await readUsage(FREE);
  assert.equal(usage.json.plan.code, 'free');
});

test('BILL-004/BILL-005 (PROBE 3 & 4): checkout.session.completed flips Free -> Pro via SDK retrieve and replay is deduplicated', { skip: !enabled }, async () => {
  const event = stripeFixtures.checkoutCompletedEvent({
    eventId: 'evt_checkout_done_0001',
    sessionId: 'cs_test_session_0001',
    customerId: 'cus_test_free_upgraded',
    subscriptionId: 'sub_test_free_upgraded',
    tenantId: FREE,
    planCode: 'pro'
  });

  const first = await sendSignedWebhook(event);
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { received: true, duplicate: false });

  // Verify real Stripe SDK retrieved the subscription fixture via GET /v1/subscriptions/:id.
  const subReqs = harness.httpClient.getRequests('GET', '/v1/subscriptions/sub_test_free_upgraded');
  assert.equal(subReqs.length, 1);
  assert.equal(subReqs[0].headers['Stripe-Version'], stripeConfig.STRIPE_API_VERSION);

  const usage = await readUsage(FREE);
  assert.equal(usage.status, 200);
  assert.equal(usage.json.plan.code, 'pro');
  assert.equal(usage.json.usage.apiCalls.limit, 50000);
  assert.equal(usage.json.usage.tokens.limit, 5000000);
  assert.equal(usage.json.subscription.status, 'active');

  // Replay the exact same event -> duplicate: true, no duplicate rows or extra SDK calls.
  const replay = await sendSignedWebhook(event);
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.json, { received: true, duplicate: true });
  assert.equal(harness.httpClient.getRequests('GET', '/v1/subscriptions/').length, 1);

  const { rows: evRows } = await pool.query('SELECT count(*)::int AS n, status FROM stripe_events GROUP BY status');
  assert.equal(evRows.length, 1);
  assert.equal(evRows[0].n, 1);
  assert.equal(evRows[0].status, 'processed');

  const { rows: subRows } = await pool.query('SELECT count(*)::int AS n FROM subscriptions WHERE tenant_id = $1', [FREE]);
  assert.equal(subRows[0].n, 1);
});

test('BILL-006/BILL-012: subscription.updated is idempotent across distinct event IDs and past_due drives 402', { skip: !enabled }, async () => {
  await postUsage(PRO, 'bill-before-pastdue-1', { type: 'api_call', quantity: 2 });

  const subUpdate1 = stripeFixtures.subscriptionUpdatedEvent({
    eventId: 'evt_sub_upd_0001',
    subscriptionId: 'sub_seed_demo_pro',
    customerId: 'cus_seed_demo_pro',
    status: 'past_due',
    priceId: harness.priceIdPro
  });
  const subUpdate2 = stripeFixtures.subscriptionUpdatedEvent({
    eventId: 'evt_sub_upd_0002',
    subscriptionId: 'sub_seed_demo_pro',
    customerId: 'cus_seed_demo_pro',
    status: 'past_due',
    priceId: harness.priceIdPro
  });

  const r1 = await sendSignedWebhook(subUpdate1);
  const r2 = await sendSignedWebhook(subUpdate2);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r2.json.duplicate, false);

  const { rows: subRows } = await pool.query('SELECT count(*)::int AS n, status FROM subscriptions WHERE tenant_id = $1 GROUP BY status', [PRO]);
  assert.equal(subRows.length, 1);
  assert.equal(subRows[0].n, 1);
  assert.equal(subRows[0].status, 'past_due');

  const blocked = await postUsage(PRO, 'bill-during-pastdue-1', { type: 'api_call', quantity: 1 });
  assert.equal(blocked.status, 402);
  assert.equal(blocked.json.error.code, 'payment_required');

  const usage = await readUsage(PRO);
  assert.equal(usage.json.usage.apiCalls.used, 2);
  assert.equal(usage.json.subscription.status, 'past_due');
});

test('BILL-011: customer.subscription.deleted returns tenant to Free immediately and keeps counters', { skip: !enabled }, async () => {
  await postUsage(PRO, 'bill-before-delete-1', { type: 'api_call', quantity: 3 });

  const delEvent = stripeFixtures.subscriptionDeletedEvent({
    eventId: 'evt_sub_del_0001',
    subscriptionId: 'sub_seed_demo_pro',
    customerId: 'cus_seed_demo_pro',
    priceId: harness.priceIdPro
  });

  const res = await sendSignedWebhook(delEvent);
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, { received: true, duplicate: false });

  const usage = await readUsage(PRO);
  assert.equal(usage.status, 200);
  assert.equal(usage.json.plan.code, 'free');
  assert.equal(usage.json.usage.apiCalls.limit, 1000);
  assert.equal(usage.json.usage.apiCalls.used, 3);
  assert.equal(usage.json.subscription.status, 'canceled');

  const { rows: tenantRows } = await pool.query('SELECT plan_code FROM tenants WHERE id = $1', [PRO]);
  assert.equal(tenantRows[0].plan_code, 'free');
});

test('BILL-007: handler failure returns 500 with status processing, then retry completes', { skip: !enabled }, async () => {
  const event = stripeFixtures.checkoutCompletedEvent({
    eventId: 'evt_retry_after_fail_01',
    sessionId: 'cs_test_retry_01',
    customerId: 'cus_test_retry_01',
    subscriptionId: 'sub_test_retry_01',
    tenantId: FREE,
    planCode: 'pro'
  });

  stripeEventsService.setWebhookTestHook(() => {
    throw new Error('simulated transient DB outage');
  });

  const failed = await sendSignedWebhook(event);
  assert.equal(failed.status, 500);
  assert.equal(failed.json.error.code, 'internal_error');

  const { rows: midRows } = await pool.query('SELECT status FROM stripe_events WHERE id = $1', [event.id]);
  assert.equal(midRows[0].status, 'processing');
  assert.equal((await readUsage(FREE)).json.plan.code, 'free');

  // Clear fault and replay -> now succeeds and marks processed.
  stripeEventsService.resetWebhookTestHook();
  const retried = await sendSignedWebhook(event);
  assert.equal(retried.status, 200);
  assert.deepEqual(retried.json, { received: true, duplicate: false });

  const { rows: endRows } = await pool.query('SELECT status FROM stripe_events WHERE id = $1', [event.id]);
  assert.equal(endRows[0].status, 'processed');
  assert.equal((await readUsage(FREE)).json.plan.code, 'pro');
});

test('BILL-007: unknown tenant and unsupported event types return 200 ignored without creating tenants', { skip: !enabled }, async () => {
  const unknownTenant = await sendSignedWebhook(
    stripeFixtures.checkoutCompletedEvent({
      eventId: 'evt_unknown_tenant_01',
      customerId: 'cus_nobody_999',
      subscriptionId: 'sub_nobody_999',
      tenantId: '99999999-9999-4999-8999-999999999999',
      planCode: 'pro'
    })
  );
  assert.equal(unknownTenant.status, 200);
  assert.deepEqual(unknownTenant.json, { received: true, ignored: true, reason: 'unknown_tenant' });

  const unsupported = await sendSignedWebhook(
    stripeFixtures.unsupportedInvoiceCreatedEvent({ eventId: 'evt_unsupported_01' })
  );
  assert.equal(unsupported.status, 200);
  assert.deepEqual(unsupported.json, { received: true, ignored: true, reason: 'unsupported_event' });

  const { rows: tenants } = await pool.query('SELECT count(*)::int AS n FROM tenants');
  assert.equal(tenants[0].n, 2);
});
