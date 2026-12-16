/**
 * Stripe test-mode configuration and client factory (BILL-008, BILL-010).
 *
 * Refuses any live Stripe secret key at startup without logging key material.
 * Treats unset or placeholder values as unconfigured (503 billing_not_configured).
 */

const Stripe = require('stripe');

const PLACEHOLDER_RE = /replace_me/i;

let cachedClient = null;
let cachedKey = null;
let testOverrides = null;

function assertTestModeKey(secretKey) {
  if (!secretKey) return;
  if (typeof secretKey !== 'string' || !secretKey.startsWith('sk_test_')) {
    throw new Error(
      'STRIPE_SECRET_KEY must be a Stripe test-mode key prefixed with "sk_test_". Live keys are refused.'
    );
  }
}

function isRealValue(value, prefix) {
  if (!value || typeof value !== 'string') return false;
  if (PLACEHOLDER_RE.test(value)) return false;
  if (prefix && !value.startsWith(prefix)) return false;
  return true;
}

function getStripeClient() {
  if (testOverrides && 'client' in testOverrides) {
    return testOverrides.client;
  }

  const secretKey = process.env.STRIPE_SECRET_KEY || null;
  assertTestModeKey(secretKey);

  if (!isRealValue(secretKey, 'sk_test_')) {
    return null;
  }

  if (!cachedClient || cachedKey !== secretKey) {
    cachedClient = new Stripe(secretKey);
    cachedKey = secretKey;
  }
  return cachedClient;
}

function getWebhookSecret() {
  if (testOverrides && 'webhookSecret' in testOverrides) {
    return testOverrides.webhookSecret;
  }
  const secret = process.env.STRIPE_WEBHOOK_SECRET || null;
  return isRealValue(secret, 'whsec_') ? secret : null;
}

function getConfiguredPriceIdPro() {
  if (testOverrides && 'priceIdPro' in testOverrides) {
    return testOverrides.priceIdPro;
  }
  const priceId = process.env.STRIPE_PRICE_ID_PRO || null;
  return isRealValue(priceId, 'price_') ? priceId : null;
}

function resolvePriceIdForPlan(plan) {
  if (!plan) return null;
  if (isRealValue(plan.stripe_price_id, 'price_')) {
    return plan.stripe_price_id;
  }
  if (plan.code === 'pro') {
    return getConfiguredPriceIdPro();
  }
  return null;
}

function setStripeTestOverrides(overrides) {
  testOverrides = overrides;
}

function resetStripeTestOverrides() {
  testOverrides = null;
}

module.exports = {
  assertTestModeKey,
  getStripeClient,
  getWebhookSecret,
  getConfiguredPriceIdPro,
  resolvePriceIdForPlan,
  setStripeTestOverrides,
  resetStripeTestOverrides
};
