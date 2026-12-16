'use strict';

/**
 * Stripe billing & webhook acceptance tests (BILL-001 … BILL-012, PROBE 3 & 4).
 *
 * Uses the real Stripe SDK HMAC-SHA256 webhook signature generation and
 * verification (`stripe.webhooks.generateTestHeaderString` + `constructEvent`)
 * against the real raw-body HTTP route, while mocking only outbound network
 * Stripe API calls (customers/checkout/subscriptions) so `npm test` needs no
 * internet access.
 */

const assert = require('node:assert/strict');
const { test, before, after, beforeEach, afterEach } = require('node:test');
const Stripe = require('stripe');

const helpers = require('./helpers/database');
const httpHelpers = require('./helpers/http');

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
const TEST_WEBHOOK_SECRET = 'whsec_test-local';
const TEST_PRICE_PRO = 'price_test_pro_monthly';

const realStripe = new Stripe('sk_test_local-mock');

let server;
let pool;
let checkoutCalls;
let customerCreateCalls;

function createMockStripeClient() {
  checkoutCalls = [];
  customerCreateCalls = [];
  return {
    webhooks: realStripe.webhooks,
    customers: {
      list: async () => ({ data: [] }),
      create: async (params) => {
        customerCreateCalls.push(params);
        return { id: 'cus_test_created_0001' };
      }
    },
    checkout: {
      sessions: {
        create: async (params) => {
          checkoutCalls.push(params);
          return {
            id: 'cs_test_session_0001',
            url: 'https://checkout.stripe.com/c/pay/cs_test_session_0001',
            expires_at: Math.floor(Date.now() / 1000) + 3600
          };
        }
      }
    },
    subscriptions: {
      retrieve: async (id) => ({
        id,
        status: 'active',
        cancel_at_period_end: false,
        current_period_start: 1793491200,
        current_period_end: 1796083200,
        items: { data: [{ price: { id: TEST_PRICE_PRO } }] }
      })
    }
  };
}

function sendSignedWebhook(eventObj, { secret = TEST_WEBHOOK_SECRET, signatureOverride } = {}) {
  const payload = JSON.stringify(eventObj);
  const signature = signatureOverride !== undefined
    ? signatureOverride
    : realStripe.webhooks.generateTestHeaderString({ payload, secret });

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
  await httpHelpers.stopServer(server);
  await pool.end();
  await appPool.end();
});

beforeEach(async () => {
  if (!enabled) return;
  await helpers.resetUsageState(pool);
  stripeEventsService.resetWebhookTestHook();
  stripeConfig.setStripeTestOverrides({
    client: createMockStripeClient(),
    webhookSecret: TEST_WEBHOOK_SECRET,
    priceIdPro: TEST_PRICE_PRO
  });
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
  assert.equal(checkoutCalls.length, 0);

  const webhook = await sendSignedWebhook({ id: 'evt_unconfigured_1', type: 'checkout.session.completed', data: { object: {} } });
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
  assert.equal(checkoutCalls.length, 0);
});

test('BILL-001/BILL-002: checkout returns a test URL with metadata and leaves tenant on Free', { skip: !enabled }, async () => {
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
  assert.match(checkout.json.checkoutUrl, /^https:\/\/checkout\.stripe\.com\//);
  assert.ok(checkout.json.expiresAt);
  assert.equal(checkoutCalls.length, 1);
  assert.equal(checkoutCalls[0].client_reference_id, FREE);
  assert.equal(checkoutCalls[0].metadata.tenant_id, FREE);
  assert.equal(checkoutCalls[0].metadata.plan_code, 'pro');
  assert.equal(checkoutCalls[0].line_items[0].price, TEST_PRICE_PRO);

  // BILL-002: tenant remains Free with no subscription row until webhook arrives.
  const usage = await readUsage(FREE);
  assert.equal(usage.status, 200);
  assert.equal(usage.json.plan.code, 'free');
  assert.equal(usage.json.subscription.status, 'active');
  const { rows: subRows } = await pool.query('SELECT * FROM subscriptions WHERE tenant_id = $1', [FREE]);
  assert.equal(subRows.length, 0);
});

test('BILL-003 (PROBE 4): forged or missing webhook signature returns 400 and writes nothing', { skip: !enabled }, async () => {
  const event = {
    id: 'evt_forged_0001',
    type: 'checkout.session.completed',
    data: { object: { customer: 'cus_forged', subscription: 'sub_forged', metadata: { tenant_id: FREE, plan_code: 'pro' } } }
  };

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

test('BILL-004/BILL-005 (PROBE 3 & 4): checkout.session.completed flips Free -> Pro and replay is deduplicated', { skip: !enabled }, async () => {
  const event = {
    id: 'evt_checkout_done_0001',
    type: 'checkout.session.completed',
    api_version: '2024-06-20',
    data: {
      object: {
        id: 'cs_test_session_0001',
        customer: 'cus_test_free_upgraded',
        subscription: 'sub_test_free_upgraded',
        client_reference_id: FREE,
        metadata: { tenant_id: FREE, plan_code: 'pro' }
      }
    }
  };

  const first = await sendSignedWebhook(event);
  assert.equal(first.status, 200);
  assert.deepEqual(first.json, { received: true, duplicate: false });

  const usage = await readUsage(FREE);
  assert.equal(usage.status, 200);
  assert.equal(usage.json.plan.code, 'pro');
  assert.equal(usage.json.usage.apiCalls.limit, 50000);
  assert.equal(usage.json.usage.tokens.limit, 5000000);
  assert.equal(usage.json.subscription.status, 'active');

  // Replay the exact same event -> duplicate: true, no duplicate rows.
  const replay = await sendSignedWebhook(event);
  assert.equal(replay.status, 200);
  assert.deepEqual(replay.json, { received: true, duplicate: true });

  const { rows: evRows } = await pool.query('SELECT count(*)::int AS n, status FROM stripe_events GROUP BY status');
  assert.equal(evRows.length, 1);
  assert.equal(evRows[0].n, 1);
  assert.equal(evRows[0].status, 'processed');

  const { rows: subRows } = await pool.query('SELECT count(*)::int AS n FROM subscriptions WHERE tenant_id = $1', [FREE]);
  assert.equal(subRows[0].n, 1);
});

test('BILL-006/BILL-012: subscription.updated is idempotent across distinct event IDs and past_due drives 402', { skip: !enabled }, async () => {
  await postUsage(PRO, 'bill-before-pastdue-1', { type: 'api_call', quantity: 2 });

  const subUpdate1 = {
    id: 'evt_sub_upd_0001',
    type: 'customer.subscription.updated',
    data: {
      object: {
        id: 'sub_seed_demo_pro',
        customer: 'cus_seed_demo_pro',
        status: 'past_due',
        cancel_at_period_end: false,
        current_period_start: 1793491200,
        current_period_end: 1796083200,
        items: { data: [{ price: { id: TEST_PRICE_PRO } }] }
      }
    }
  };
  const subUpdate2 = { ...subUpdate1, id: 'evt_sub_upd_0002' };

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

  const delEvent = {
    id: 'evt_sub_del_0001',
    type: 'customer.subscription.deleted',
    data: {
      object: {
        id: 'sub_seed_demo_pro',
        customer: 'cus_seed_demo_pro',
        status: 'canceled',
        current_period_start: 1793491200,
        current_period_end: 1796083200
      }
    }
  };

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
  const event = {
    id: 'evt_retry_after_fail_01',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_test_retry_01',
        customer: 'cus_test_retry_01',
        subscription: 'sub_test_retry_01',
        metadata: { tenant_id: FREE, plan_code: 'pro' }
      }
    }
  };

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
  const unknownTenant = await sendSignedWebhook({
    id: 'evt_unknown_tenant_01',
    type: 'checkout.session.completed',
    data: {
      object: {
        customer: 'cus_nobody_999',
        subscription: 'sub_nobody_999',
        metadata: { tenant_id: '99999999-9999-4999-8999-999999999999', plan_code: 'pro' }
      }
    }
  });
  assert.equal(unknownTenant.status, 200);
  assert.deepEqual(unknownTenant.json, { received: true, ignored: true, reason: 'unknown_tenant' });

  const unsupported = await sendSignedWebhook({
    id: 'evt_unsupported_01',
    type: 'invoice.created',
    data: { object: { id: 'in_test_01' } }
  });
  assert.equal(unsupported.status, 200);
  assert.deepEqual(unsupported.json, { received: true, ignored: true, reason: 'unsupported_event' });

  const { rows: tenants } = await pool.query('SELECT count(*)::int AS n FROM tenants');
  assert.equal(tenants[0].n, 2);
});
