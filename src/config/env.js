require('dotenv').config();

const { assertTestModeKey, resolveLocalApiOverride } = require('./stripe');

const environment = process.env.NODE_ENV || 'development';
const stripeSecretKey = process.env.STRIPE_SECRET_KEY || null;

// BILL-008: refuse non-test Stripe keys and non-loopback/production API overrides at startup.
assertTestModeKey(stripeSecretKey);
resolveLocalApiOverride(process.env);

module.exports = {
  nodeEnv: environment,
  isProduction: environment === 'production',
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL,
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  appBaseUrl: process.env.APP_BASE_URL || `http://localhost:${Number(process.env.PORT || 3000)}`,
  stripe: {
    secretKey: stripeSecretKey,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || null,
    priceIdPro: process.env.STRIPE_PRICE_ID_PRO || null
  }
};
