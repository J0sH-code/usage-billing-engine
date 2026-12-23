'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const Stripe = require('stripe');

const {
  STRIPE_API_VERSION,
  assertTestModeKey,
  createStripeClient,
  resolveLocalApiOverride
} = require('../src/config/stripe');
const { validateCheckoutBody } = require('../src/validators/billing');
const stripeFixtures = require('./fixtures/stripe');
const { createMockStripeHarness } = require('./helpers/stripe-mock');

test('BILL-008: assertTestModeKey refuses sk_live_ keys without leaking the secret', () => {
  const fakeLive = 'sk_live_dummy-secret';
  assert.throws(
    () => assertTestModeKey(fakeLive),
    (err) => {
      assert.match(err.message, /sk_test_/);
      assert.ok(!err.message.includes('dummy-secret'));
      return true;
    }
  );
});

test('BILL-008: assertTestModeKey refuses arbitrary non-sk_test_ keys and allows empty or sk_test_', () => {
  assert.throws(() => assertTestModeKey('rk_test_12345'), /sk_test_/);
  assert.doesNotThrow(() => assertTestModeKey(null));
  assert.doesNotThrow(() => assertTestModeKey(undefined));
  assert.doesNotThrow(() => assertTestModeKey(''));
  assert.doesNotThrow(() => assertTestModeKey('sk_test_placeholder'));
});

test('BILL-008/BILL-010: createStripeClient pins STRIPE_API_VERSION, rejects live keys, and ignores placeholders', () => {
  assert.equal(createStripeClient(null), null);
  assert.equal(createStripeClient('sk_test_replace_me'), null);
  assert.throws(() => createStripeClient('sk_live_never_allowed'), /sk_test_/);

  const client = createStripeClient('sk_test_unit_version_check');
  assert.ok(client instanceof Stripe);
  assert.equal(client.getApiField('version'), STRIPE_API_VERSION);
  assert.equal(STRIPE_API_VERSION, '2023-10-16');
});

test('BILL-008: resolveLocalApiOverride allows loopback overrides outside production and refuses external or prod overrides', () => {
  assert.equal(resolveLocalApiOverride({ NODE_ENV: 'development' }), null);

  const local = resolveLocalApiOverride({
    NODE_ENV: 'development',
    STRIPE_API_HOST: '127.0.0.1',
    STRIPE_API_PORT: '12111',
    STRIPE_API_PROTOCOL: 'http'
  });
  assert.deepEqual(local, {
    host: '127.0.0.1',
    port: 12111,
    protocol: 'http',
    maxNetworkRetries: 0,
    telemetry: false
  });

  assert.throws(
    () => resolveLocalApiOverride({ NODE_ENV: 'production', STRIPE_API_HOST: '127.0.0.1' }),
    /production/
  );
  assert.throws(
    () => resolveLocalApiOverride({ NODE_ENV: 'development', STRIPE_API_HOST: 'evil.example.com' }),
    /loopback/
  );
  assert.throws(
    () => resolveLocalApiOverride({ NODE_ENV: 'development', STRIPE_API_HOST: '127.0.0.1', STRIPE_API_PORT: '99999' }),
    /STRIPE_API_PORT/
  );
});

test('BILL-001: real Stripe Node SDK executes customers, checkout sessions, and subscriptions via mocked HttpClient fixtures', async () => {
  const harness = createMockStripeHarness();
  const { stripe, httpClient, priceIdPro } = harness;

  assert.ok(stripe instanceof Stripe);

  const listed = await stripe.customers.list({ email: 'free@example.com', limit: 1 });
  assert.equal(listed.object, 'list');
  assert.equal(listed.data.length, 0);

  const createdCustomer = await stripe.customers.create({
    email: 'free@example.com',
    name: 'Demo Free Co',
    metadata: { tenant_id: '11111111-1111-4111-8111-111111111111' }
  });
  assert.equal(createdCustomer.object, 'customer');
  assert.equal(createdCustomer.livemode, false);
  assert.equal(createdCustomer.id, 'cus_test_created_0001');
  assert.equal(createdCustomer.lastResponse.requestId, 'req_test_0002');

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: createdCustomer.id,
    client_reference_id: '11111111-1111-4111-8111-111111111111',
    line_items: [{ price: priceIdPro, quantity: 1 }],
    success_url: 'http://localhost:3000/billing/success',
    cancel_url: 'http://localhost:3000/billing/cancel',
    metadata: {
      tenant_id: '11111111-1111-4111-8111-111111111111',
      plan_code: 'pro'
    },
    subscription_data: {
      metadata: {
        tenant_id: '11111111-1111-4111-8111-111111111111',
        plan_code: 'pro'
      }
    }
  });
  assert.equal(session.object, 'checkout.session');
  assert.equal(session.id, 'cs_test_session_0001');
  assert.equal(session.livemode, false);
  assert.match(session.url, /^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/);

  const sub = await stripe.subscriptions.retrieve('sub_test_unit_01');
  assert.equal(sub.object, 'subscription');
  assert.equal(sub.status, 'active');
  assert.equal(sub.items.data[0].price.id, priceIdPro);

  assert.equal(httpClient.requests.length, 4);
  for (const req of httpClient.requests) {
    assert.equal(req.host, 'api.stripe.com');
    assert.equal(req.headers['Stripe-Version'], STRIPE_API_VERSION);
    assert.equal(req.headers.Authorization, `Bearer ${harness.secretKey}`);
  }

  const checkoutReq = httpClient.getRequests('POST', '/v1/checkout/sessions')[0];
  assert.equal(checkoutReq.params.mode, 'subscription');
  assert.equal(checkoutReq.params.customer, 'cus_test_created_0001');
  assert.equal(checkoutReq.params['line_items[0][price]'], priceIdPro);
  assert.equal(checkoutReq.params['line_items[0][quantity]'], '1');
  assert.equal(checkoutReq.params['metadata[tenant_id]'], '11111111-1111-4111-8111-111111111111');
  assert.equal(checkoutReq.params['metadata[plan_code]'], 'pro');
  assert.equal(
    checkoutReq.params['subscription_data[metadata][tenant_id]'],
    '11111111-1111-4111-8111-111111111111'
  );
});

test('BILL-003: real Stripe Node SDK constructs and rejects webhook fixture signatures on raw bytes', () => {
  const harness = createMockStripeHarness();
  const { stripe, webhookSecret, signWebhookPayload } = harness;
  const fixtureEvent = stripeFixtures.checkoutCompletedEvent({
    tenantId: '11111111-1111-4111-8111-111111111111'
  });

  const { payload, signature } = signWebhookPayload(fixtureEvent);
  const verified = stripe.webhooks.constructEvent(Buffer.from(payload, 'utf8'), signature, webhookSecret);
  assert.equal(verified.object, 'event');
  assert.equal(verified.id, fixtureEvent.id);
  assert.equal(verified.api_version, STRIPE_API_VERSION);
  assert.equal(verified.livemode, false);

  // Tampered raw byte must fail signature verification.
  assert.throws(
    () => stripe.webhooks.constructEvent(Buffer.from(`${payload} `, 'utf8'), signature, webhookSecret),
    Stripe.errors.StripeSignatureVerificationError
  );

  // Wrong webhook signing secret must fail verification.
  assert.throws(
    () => stripe.webhooks.constructEvent(Buffer.from(payload, 'utf8'), signature, 'whsec_wrong_secret'),
    Stripe.errors.StripeSignatureVerificationError
  );

  // Stale timestamp outside default 300s tolerance must fail verification.
  const staleTimestamp = Math.floor(Date.now() / 1000) - 600;
  const stale = signWebhookPayload(fixtureEvent, { timestamp: staleTimestamp });
  assert.throws(
    () => stripe.webhooks.constructEvent(Buffer.from(stale.payload, 'utf8'), stale.signature, webhookSecret),
    Stripe.errors.StripeSignatureVerificationError
  );
});

test('BILL-001: real Stripe Node SDK converts mocked API 400 error fixtures into StripeInvalidRequestError', async () => {
  const harness = createMockStripeHarness({
    responseOverrides: {
      'POST /v1/checkout/sessions': () => ({
        statusCode: 400,
        body: stripeFixtures.buildStripeErrorFixture({
          type: 'invalid_request_error',
          code: 'resource_missing',
          param: 'line_items[0][price]',
          message: 'No such price: price_test_missing'
        })
      })
    }
  });

  await assert.rejects(
    () => harness.stripe.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: 'price_test_missing', quantity: 1 }],
      success_url: 'http://localhost:3000/s',
      cancel_url: 'http://localhost:3000/c'
    }),
    (err) => {
      assert.ok(err instanceof Stripe.errors.StripeInvalidRequestError);
      assert.equal(err.code, 'resource_missing');
      assert.equal(err.param, 'line_items[0][price]');
      assert.equal(err.statusCode, 400);
      return true;
    }
  );
});

test('BILL-009: checkout validator accepts loopback redirects in development', () => {
  const res = validateCheckoutBody({
    planCode: 'pro',
    successUrl: 'http://localhost:3000/billing/success',
    cancelUrl: 'http://127.0.0.1:3000/billing/cancel'
  }, { isProduction: false });
  assert.equal(res.ok, true);
  assert.equal(res.value.planCode, 'pro');
});

test('BILL-009: checkout validator rejects external redirect URLs outside production with 400', () => {
  const res = validateCheckoutBody({
    planCode: 'pro',
    successUrl: 'https://evil.example.com/steal',
    cancelUrl: 'http://localhost:3000/cancel'
  }, { isProduction: false });
  assert.equal(res.ok, false);
  assert.equal(res.status, 400);
  assert.equal(res.code, 'invalid_redirect_url');
  assert.ok(res.errors.some((e) => e.field === 'successUrl' && e.issue === 'non_loopback_redirect'));
});

test('BILL-009: checkout validator rejects non-http(s) schemes and allows https in production', () => {
  const badScheme = validateCheckoutBody({
    planCode: 'pro',
    successUrl: 'javascript:alert(1)',
    cancelUrl: 'http://localhost:3000/cancel'
  }, { isProduction: true });
  assert.equal(badScheme.ok, false);
  assert.equal(badScheme.status, 400);
  assert.equal(badScheme.code, 'invalid_redirect_url');

  const prodOk = validateCheckoutBody({
    planCode: 'pro',
    successUrl: 'https://app.example.com/billing/success',
    cancelUrl: 'https://app.example.com/billing/cancel'
  }, { isProduction: true });
  assert.equal(prodOk.ok, true);
});

test('BILL-001: checkout validator rejects unknown fields and missing planCode with 422', () => {
  const unknown = validateCheckoutBody({
    planCode: 'pro',
    successUrl: 'http://localhost:3000/s',
    cancelUrl: 'http://localhost:3000/c',
    priceId: 'price_injected'
  });
  assert.equal(unknown.ok, false);
  assert.equal(unknown.status, 422);
  assert.equal(unknown.code, 'validation_failed');
  assert.ok(unknown.errors.some((e) => e.field === 'priceId'));
});
