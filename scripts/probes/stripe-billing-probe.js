'use strict';

/**
 * Live-server Stripe billing & webhook acceptance probe (PROBE 3 & PROBE 4).
 *
 * Exercises the real `node src/server.js` HTTP server, real Express raw-body
 * middleware, real `stripe-node` SDK HTTP calls (pinned `2023-10-16`), real
 * HMAC-SHA256 webhook signatures, and real PostgreSQL persistence — without
 * needing a live Stripe Dashboard account.
 *
 * By default, starts an ephemeral loopback HTTP server backed by OpenAPI-shaped
 * fixtures (`test/fixtures/stripe.js`). If `STRIPE_API_HOST` is already set in
 * the environment (for example `127.0.0.1` + `STRIPE_API_PORT=12111` for
 * official `stripe/stripe-mock`), the probe points `node src/server.js` at that
 * server instead.
 *
 * Usage:
 *   TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/usage_billing_test \
 *     node scripts/probes/stripe-billing-probe.js
 */

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const Stripe = require('stripe');

const { STRIPE_API_VERSION } = require('../../src/config/stripe');
const dbHelpers = require('../../test/helpers/database');
const stripeFixtures = require('../../test/fixtures/stripe');

const ROOT = path.join(__dirname, '..', '..');
const FREE_TENANT_ID = dbHelpers.FREE_TENANT_ID;
const SYNTHETIC_SECRET_KEY = 'sk_test_local_probe_fixture';
const SYNTHETIC_WEBHOOK_SECRET = 'whsec_local_probe_fixture';
const SYNTHETIC_PRICE_PRO = stripeFixtures.DEFAULT_PRICE_ID_PRO;

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function readStream(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function parseForm(raw) {
  const out = {};
  if (!raw) return out;
  for (const [k, v] of new URLSearchParams(raw).entries()) {
    out[k] = v;
  }
  return out;
}

function startLocalStripeFixtureServer() {
  const requests = [];
  let customerSeq = 0;
  let sessionSeq = 0;
  let reqSeq = 0;

  const server = http.createServer(async (req, res) => {
    const rawBody = await readStream(req);
    const [pathname, queryStr = ''] = req.url.split('?');
    const query = parseForm(queryStr);
    const params = parseForm(rawBody);
    const requestId = `req_probe_${String(++reqSeq).padStart(4, '0')}`;

    requests.push({
      method: req.method,
      pathname,
      query,
      params,
      stripeVersion: req.headers['stripe-version'] || null,
      hasBearerAuth: typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer sk_test_')
    });

    const sendJson = (statusCode, body) => {
      res.writeHead(statusCode, {
        'content-type': 'application/json',
        'request-id': requestId,
        'stripe-version': STRIPE_API_VERSION
      });
      res.end(JSON.stringify(body));
    };

    if (req.method === 'GET' && pathname === '/v1/customers') {
      return sendJson(200, stripeFixtures.buildCustomerListFixture([]));
    }

    if (req.method === 'POST' && pathname === '/v1/customers') {
      const id = `cus_test_probe_${String(++customerSeq).padStart(4, '0')}`;
      return sendJson(200, stripeFixtures.buildCustomerFixture({
        id,
        email: params.email || null,
        name: params.name || null,
        metadata: params['metadata[tenant_id]'] ? { tenant_id: params['metadata[tenant_id]'] } : {}
      }));
    }

    if (req.method === 'POST' && pathname === '/v1/checkout/sessions') {
      const id = `cs_test_probe_${String(++sessionSeq).padStart(4, '0')}`;
      return sendJson(200, stripeFixtures.buildCheckoutSessionFixture({
        id,
        customer: params.customer || null,
        clientReferenceId: params.client_reference_id || null,
        successUrl: params.success_url,
        cancelUrl: params.cancel_url,
        metadata: {
          ...(params['metadata[tenant_id]'] ? { tenant_id: params['metadata[tenant_id]'] } : {}),
          ...(params['metadata[plan_code]'] ? { plan_code: params['metadata[plan_code]'] } : {})
        }
      }));
    }

    if (req.method === 'GET' && pathname.startsWith('/v1/subscriptions/')) {
      const subId = pathname.slice('/v1/subscriptions/'.length);
      return sendJson(200, stripeFixtures.buildSubscriptionFixture({
        id: subId,
        priceId: SYNTHETIC_PRICE_PRO
      }));
    }

    return sendJson(404, stripeFixtures.buildStripeErrorFixture({
      message: `Unmocked local Stripe probe path: ${req.method} ${pathname}`
    }));
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        host: '127.0.0.1',
        port,
        protocol: 'http',
        requests,
        close: () => new Promise((done) => server.close(done))
      });
    });
  });
}

function httpRequest(port, method, reqPath, { headers = {}, body, rawBody } = {}) {
  return new Promise((resolve, reject) => {
    const payload = rawBody !== undefined
      ? rawBody
      : (body !== undefined ? JSON.stringify(body) : null);

    const finalHeaders = { ...headers };
    if (payload !== null) {
      if (!finalHeaders['Content-Type'] && !finalHeaders['content-type']) {
        finalHeaders['Content-Type'] = 'application/json';
      }
      finalHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      { hostname: '127.0.0.1', port, path: reqPath, method, headers: finalHeaders },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch (_) {
            json = null;
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function waitForHealth(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await httpRequest(port, 'GET', '/health');
      if (res.status === 200 && res.json?.database === 'up') {
        return res;
      }
    } catch (_) {
      // Server still starting.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for live server on 127.0.0.1:${port}/health`);
}

async function main() {
  const dbUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('Set TEST_DATABASE_URL (recommended) or DATABASE_URL before running this probe.');
    process.exit(1);
  }

  // Ensure dbHelpers points at the chosen probe DB.
  process.env.TEST_DATABASE_URL = dbUrl;
  dbHelpers.prepareDatabase();
  const pool = dbHelpers.createPool();
  await dbHelpers.resetUsageState(pool);

  const externalMockHost = process.env.STRIPE_API_HOST || null;
  const localStripeServer = externalMockHost ? null : await startLocalStripeFixtureServer();
  const stripeHost = externalMockHost || localStripeServer.host;
  const stripePort = externalMockHost
    ? Number(process.env.STRIPE_API_PORT || 12111)
    : localStripeServer.port;
  const stripeProtocol = externalMockHost
    ? (process.env.STRIPE_API_PROTOCOL || 'http')
    : localStripeServer.protocol;

  const appPort = await getFreePort();
  const serverLogs = [];

  const serverProc = spawn(process.execPath, [path.join(ROOT, 'src', 'server.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      NODE_ENV: 'development',
      PORT: String(appPort),
      DATABASE_URL: dbUrl,
      APP_BASE_URL: `http://localhost:${appPort}`,
      STRIPE_SECRET_KEY: SYNTHETIC_SECRET_KEY,
      STRIPE_WEBHOOK_SECRET: SYNTHETIC_WEBHOOK_SECRET,
      STRIPE_PRICE_ID_PRO: SYNTHETIC_PRICE_PRO,
      STRIPE_API_HOST: stripeHost,
      STRIPE_API_PORT: String(stripePort),
      STRIPE_API_PROTOCOL: stripeProtocol
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  serverProc.stdout.on('data', (d) => serverLogs.push(d.toString('utf8').trim()));
  serverProc.stderr.on('data', (d) => serverLogs.push(d.toString('utf8').trim()));

  const stripeSigner = new Stripe(SYNTHETIC_SECRET_KEY, { apiVersion: STRIPE_API_VERSION });

  try {
    const health = await waitForHealth(appPort);
    const dbName = new URL(dbUrl).pathname.replace(/^\//, '');

    console.log('=== Live-Server Stripe Billing Probe (PROBE 3 & PROBE 4) ===');
    console.log(`Server:          node src/server.js on http://127.0.0.1:${appPort} (health=${health.status} database=${health.json.database})`);
    console.log(`Database:        ${dbName} (migrated, seeded, reset)`);
    console.log(`Stripe target:   ${stripeProtocol}://${stripeHost}:${stripePort} (${externalMockHost ? 'external stripe-mock' : 'local OpenAPI fixture HTTP server'})`);
    console.log(`Stripe SDK:      stripe@${Stripe.PACKAGE_VERSION} (pinned apiVersion=${STRIPE_API_VERSION}, key=sk_test_...redacted, webhook=whsec_...redacted)`);
    console.log('');

    // 1. Baseline read: Free tenant
    const beforeUsage = await httpRequest(appPort, 'GET', '/v1/usage', {
      headers: { 'X-Tenant-Id': FREE_TENANT_ID }
    });
    assert.equal(beforeUsage.status, 200);
    assert.equal(beforeUsage.json.plan.code, 'free');
    assert.equal(beforeUsage.json.usage.apiCalls.limit, 1000);
    assert.equal(beforeUsage.json.usage.tokens.limit, 100000);
    console.log(`[1] GET /v1/usage (before)         -> ${beforeUsage.status} plan=${beforeUsage.json.plan.code} limits=${beforeUsage.json.usage.apiCalls.limit}/${beforeUsage.json.usage.tokens.limit} status=${beforeUsage.json.subscription.status}`);

    // 2. PROBE 3 part A: Create Checkout session via live server -> stripe-node -> local Stripe HTTP mock
    const checkout = await httpRequest(appPort, 'POST', '/v1/billing/checkout', {
      headers: { 'X-Tenant-Id': FREE_TENANT_ID },
      body: {
        planCode: 'pro',
        successUrl: `http://localhost:${appPort}/billing/success`,
        cancelUrl: `http://localhost:${appPort}/billing/cancel`
      }
    });
    assert.equal(checkout.status, 200);
    assert.match(checkout.json.sessionId, /^cs_test_/);
    assert.match(checkout.json.checkoutUrl, /^https:\/\/checkout\.stripe\.com\//);
    console.log(`[2] POST /v1/billing/checkout      -> ${checkout.status} sessionId=${checkout.json.sessionId} url=https://checkout.stripe.com/...redacted`);

    // Verify BILL-002: tenant is still Free until verified webhook arrives
    const afterCheckout = await httpRequest(appPort, 'GET', '/v1/usage', {
      headers: { 'X-Tenant-Id': FREE_TENANT_ID }
    });
    assert.equal(afterCheckout.status, 200);
    assert.equal(afterCheckout.json.plan.code, 'free');
    const { rows: subsAfterCheckout } = await pool.query(
      'SELECT count(*)::int AS n FROM subscriptions WHERE tenant_id = $1',
      [FREE_TENANT_ID]
    );
    assert.equal(subsAfterCheckout[0].n, 0);
    console.log(`[3] GET /v1/usage (post-checkout)  -> ${afterCheckout.status} plan=${afterCheckout.json.plan.code} subscriptions=${subsAfterCheckout[0].n} (BILL-002 verified)`);

    // 3. PROBE 4 part A: Forged signature -> 400 invalid_signature, 0 stripe_events rows
    const upgradeEvent = stripeFixtures.checkoutCompletedEvent({
      eventId: 'evt_live_probe_checkout_01',
      sessionId: checkout.json.sessionId,
      customerId: 'cus_test_probe_0001',
      subscriptionId: 'sub_test_probe_0001',
      tenantId: FREE_TENANT_ID,
      planCode: 'pro'
    });
    const rawPayload = JSON.stringify(upgradeEvent);

    const forged = await httpRequest(appPort, 'POST', '/webhooks/stripe', {
      headers: { 'Stripe-Signature': 't=1700000000,v1=deadbeef' },
      rawBody: rawPayload
    });
    assert.equal(forged.status, 400);
    assert.equal(forged.json.error.code, 'invalid_signature');
    const { rows: evAfterForge } = await pool.query('SELECT count(*)::int AS n FROM stripe_events');
    assert.equal(evAfterForge[0].n, 0);
    console.log(`[4] POST /webhooks/stripe (forged) -> ${forged.status} code=${forged.json.error.code} stripe_events=${evAfterForge[0].n} (PROBE 4 verified)`);

    // 4. PROBE 3 part B: Real HMAC-SHA256 signed checkout.session.completed -> Free -> Pro immediately
    const validSig = stripeSigner.webhooks.generateTestHeaderString({
      payload: rawPayload,
      secret: SYNTHETIC_WEBHOOK_SECRET
    });
    const delivered = await httpRequest(appPort, 'POST', '/webhooks/stripe', {
      headers: { 'Stripe-Signature': validSig },
      rawBody: rawPayload
    });
    assert.equal(delivered.status, 200);
    assert.deepEqual(delivered.json, { received: true, duplicate: false });

    const afterWebhook = await httpRequest(appPort, 'GET', '/v1/usage', {
      headers: { 'X-Tenant-Id': FREE_TENANT_ID }
    });
    assert.equal(afterWebhook.status, 200);
    assert.equal(afterWebhook.json.plan.code, 'pro');
    assert.equal(afterWebhook.json.usage.apiCalls.limit, 50000);
    assert.equal(afterWebhook.json.usage.tokens.limit, 5000000);
    assert.equal(afterWebhook.json.subscription.status, 'active');
    console.log(`[5] POST /webhooks/stripe (signed) -> ${delivered.status} ${JSON.stringify(delivered.json)}`);
    console.log(`[6] GET /v1/usage (post-webhook)   -> ${afterWebhook.status} plan=${afterWebhook.json.plan.code} limits=${afterWebhook.json.usage.apiCalls.limit}/${afterWebhook.json.usage.tokens.limit} status=${afterWebhook.json.subscription.status} (PROBE 3 verified)`);

    // 5. PROBE 4 part B: Replay exact same signed webhook -> duplicate: true, 1 row
    const replay = await httpRequest(appPort, 'POST', '/webhooks/stripe', {
      headers: { 'Stripe-Signature': validSig },
      rawBody: rawPayload
    });
    assert.equal(replay.status, 200);
    assert.deepEqual(replay.json, { received: true, duplicate: true });
    const { rows: evAfterReplay } = await pool.query('SELECT count(*)::int AS n FROM stripe_events');
    const { rows: subsAfterReplay } = await pool.query(
      'SELECT count(*)::int AS n FROM subscriptions WHERE tenant_id = $1',
      [FREE_TENANT_ID]
    );
    assert.equal(evAfterReplay[0].n, 1);
    assert.equal(subsAfterReplay[0].n, 1);
    console.log(`[7] POST /webhooks/stripe (replay) -> ${replay.status} ${JSON.stringify(replay.json)} stripe_events=${evAfterReplay[0].n} subscriptions=${subsAfterReplay[0].n} (PROBE 4 verified)`);

    // 6. Verify BILL-012 (past_due -> 402) and BILL-011 (deleted -> free, counters kept) live
    const meterOne = await httpRequest(appPort, 'POST', '/v1/usage', {
      headers: { 'X-Tenant-Id': FREE_TENANT_ID, 'Idempotency-Key': 'live-probe-meter-0001' },
      body: { type: 'api_call', quantity: 2 }
    });
    assert.equal(meterOne.status, 201);

    const pastDueEvent = stripeFixtures.subscriptionUpdatedEvent({
      eventId: 'evt_live_probe_past_due_01',
      subscriptionId: 'sub_test_probe_0001',
      customerId: 'cus_test_probe_0001',
      status: 'past_due',
      tenantId: FREE_TENANT_ID,
      priceId: SYNTHETIC_PRICE_PRO
    });
    const pastDueRaw = JSON.stringify(pastDueEvent);
    const pastDueSig = stripeSigner.webhooks.generateTestHeaderString({
      payload: pastDueRaw,
      secret: SYNTHETIC_WEBHOOK_SECRET
    });
    const pastDueRes = await httpRequest(appPort, 'POST', '/webhooks/stripe', {
      headers: { 'Stripe-Signature': pastDueSig },
      rawBody: pastDueRaw
    });
    assert.equal(pastDueRes.status, 200);

    const blocked = await httpRequest(appPort, 'POST', '/v1/usage', {
      headers: { 'X-Tenant-Id': FREE_TENANT_ID, 'Idempotency-Key': 'live-probe-pastdue-0002' },
      body: { type: 'api_call', quantity: 1 }
    });
    assert.equal(blocked.status, 402);
    assert.equal(blocked.json.error.code, 'payment_required');
    console.log(`[8] past_due + POST /v1/usage      -> ${blocked.status} code=${blocked.json.error.code} (BILL-012 verified)`);

    const deletedEvent = stripeFixtures.subscriptionDeletedEvent({
      eventId: 'evt_live_probe_deleted_01',
      subscriptionId: 'sub_test_probe_0001',
      customerId: 'cus_test_probe_0001',
      tenantId: FREE_TENANT_ID,
      priceId: SYNTHETIC_PRICE_PRO
    });
    const deletedRaw = JSON.stringify(deletedEvent);
    const deletedSig = stripeSigner.webhooks.generateTestHeaderString({
      payload: deletedRaw,
      secret: SYNTHETIC_WEBHOOK_SECRET
    });
    const deletedRes = await httpRequest(appPort, 'POST', '/webhooks/stripe', {
      headers: { 'Stripe-Signature': deletedSig },
      rawBody: deletedRaw
    });
    assert.equal(deletedRes.status, 200);

    const afterDelete = await httpRequest(appPort, 'GET', '/v1/usage', {
      headers: { 'X-Tenant-Id': FREE_TENANT_ID }
    });
    assert.equal(afterDelete.status, 200);
    assert.equal(afterDelete.json.plan.code, 'free');
    assert.equal(afterDelete.json.usage.apiCalls.used, 2);
    assert.equal(afterDelete.json.usage.apiCalls.limit, 1000);
    assert.equal(afterDelete.json.subscription.status, 'canceled');
    console.log(`[9] deleted + GET /v1/usage        -> ${afterDelete.status} plan=${afterDelete.json.plan.code} used=${afterDelete.json.usage.apiCalls.used}/${afterDelete.json.usage.apiCalls.limit} status=${afterDelete.json.subscription.status} (BILL-011 verified)`);

    if (localStripeServer) {
      const outboundSummary = localStripeServer.requests
        .map((r) => `${r.method} ${r.pathname} (Stripe-Version=${r.stripeVersion})`)
        .join(', ');
      for (const r of localStripeServer.requests) {
        assert.equal(r.stripeVersion, STRIPE_API_VERSION);
        assert.equal(r.hasBearerAuth, true);
      }
      console.log('');
      console.log(`Outbound stripe-node HTTP calls observed (${localStripeServer.requests.length}): ${outboundSummary}`);
    }

    console.log('');
    console.log('PASS: Live-server PROBE 3 & PROBE 4 completed cleanly.');
  } finally {
    serverProc.kill();
    await new Promise((r) => serverProc.once('exit', r));
    if (localStripeServer) {
      await localStripeServer.close();
    }
    await pool.end();
  }
}

main().catch((err) => {
  console.error('PROBE FAILED:', err);
  process.exit(1);
});
