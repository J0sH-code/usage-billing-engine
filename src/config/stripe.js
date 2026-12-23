/**
 * Stripe test-mode configuration and client factory (BILL-008, BILL-010).
 *
 * Refuses any live Stripe secret key at startup without logging key material.
 * Treats unset or placeholder values as unconfigured (503 billing_not_configured).
 */

const Stripe = require('stripe');

// Pinned Stripe API release version matching stripe@14.25.0 (see Stripe SDK versioning docs).
const STRIPE_API_VERSION = '2023-10-16';
const PLACEHOLDER_RE = /replace_me/i;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

let cachedClient = null;
let cachedCacheKey = null;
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

function createStripeClient(secretKey, options = {}) {
  assertTestModeKey(secretKey);
  if (!isRealValue(secretKey, 'sk_test_')) {
    return null;
  }

  return new Stripe(secretKey, {
    apiVersion: STRIPE_API_VERSION,
    ...options
  });
}

function resolveLocalApiOverride(envObj = process.env) {
  const host = envObj.STRIPE_API_HOST || null;
  const portRaw = envObj.STRIPE_API_PORT || null;
  const protocol = envObj.STRIPE_API_PROTOCOL || null;

  if (!host && !portRaw && !protocol) {
    return null;
  }

  if (envObj.NODE_ENV === 'production') {
    throw new Error('STRIPE_API_HOST/PORT/PROTOCOL overrides are not allowed when NODE_ENV=production.');
  }

  const normalizedHost = (host || '127.0.0.1').trim().toLowerCase();
  if (!LOOPBACK_HOSTS.has(normalizedHost)) {
    throw new Error('STRIPE_API_HOST must be a loopback address (localhost, 127.0.0.1, or ::1).');
  }

  const resolvedProtocol = (protocol || 'http').trim().toLowerCase();
  if (resolvedProtocol !== 'http' && resolvedProtocol !== 'https') {
    throw new Error('STRIPE_API_PROTOCOL must be "http" or "https".');
  }

  const port = portRaw ? Number(portRaw) : (resolvedProtocol === 'http' ? 12111 : 443);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('STRIPE_API_PORT must be an integer between 1 and 65535.');
  }

  return {
    host: normalizedHost,
    port,
    protocol: resolvedProtocol,
    maxNetworkRetries: 0,
    telemetry: false
  };
}

function getStripeClient() {
  if (testOverrides && 'client' in testOverrides) {
    return testOverrides.client;
  }

  const secretKey = (testOverrides && 'secretKey' in testOverrides)
    ? testOverrides.secretKey
    : (process.env.STRIPE_SECRET_KEY || null);

  if (testOverrides && testOverrides.httpClient) {
    return createStripeClient(secretKey, {
      httpClient: testOverrides.httpClient,
      maxNetworkRetries: 0,
      telemetry: false
    });
  }

  assertTestModeKey(secretKey);

  if (!isRealValue(secretKey, 'sk_test_')) {
    return null;
  }

  const localApi = resolveLocalApiOverride(process.env);
  const cacheKey = JSON.stringify([secretKey, localApi]);

  if (!cachedClient || cachedCacheKey !== cacheKey) {
    cachedClient = createStripeClient(secretKey, localApi || {});
    cachedCacheKey = cacheKey;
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
  STRIPE_API_VERSION,
  assertTestModeKey,
  createStripeClient,
  resolveLocalApiOverride,
  getStripeClient,
  getWebhookSecret,
  getConfiguredPriceIdPro,
  resolvePriceIdForPlan,
  setStripeTestOverrides,
  resetStripeTestOverrides
};
