require('dotenv').config();

const environment = process.env.NODE_ENV || 'development';

module.exports = {
  nodeEnv: environment,
  isProduction: environment === 'production',
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL,
  testDatabaseUrl: process.env.TEST_DATABASE_URL,
  appBaseUrl: process.env.APP_BASE_URL || `http://localhost:${Number(process.env.PORT || 3000)}`,
  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY || null,
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || null,
    priceIdPro: process.env.STRIPE_PRICE_ID_PRO || null
  }
};
