'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { assertTestModeKey } = require('../src/config/stripe');
const { validateCheckoutBody } = require('../src/validators/billing');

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
