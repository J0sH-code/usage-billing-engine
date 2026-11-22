#!/usr/bin/env node
'use strict';

/**
 * Idempotent seed (TEN-001, TEN-007).
 *
 * Creates the two catalogue plans and two demo tenants:
 *   - Demo Free Co: free plan, no subscription row
 *   - Demo Pro Co:  pro plan, active subscription with synthetic Stripe IDs
 *
 * Safe to run repeatedly; it never touches usage events or counters.
 */

require('dotenv').config();

const { Pool } = require('pg');

const dbUrl = process.env.DATABASE_URL || process.env.TEST_DATABASE_URL;
if (!dbUrl) {
  console.error('ERROR: Neither DATABASE_URL nor TEST_DATABASE_URL is set.');
  process.exit(1);
}

const pool = new Pool({ connectionString: dbUrl });

const FREE_TENANT_ID = '11111111-1111-4111-8111-111111111111';
const PRO_TENANT_ID = '22222222-2222-4222-8222-222222222222';

async function seed() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(
      `INSERT INTO plans (code, name, api_calls_limit, tokens_limit, price_micros, is_purchasable)
       VALUES ('free', 'Free', 1000, 100000, 0, false)
       ON CONFLICT (code) DO UPDATE
       SET name = EXCLUDED.name,
           api_calls_limit = EXCLUDED.api_calls_limit,
           tokens_limit = EXCLUDED.tokens_limit,
           price_micros = EXCLUDED.price_micros,
           is_purchasable = EXCLUDED.is_purchasable`
    );

    await client.query(
      `INSERT INTO plans (code, name, api_calls_limit, tokens_limit, price_micros, is_purchasable)
       VALUES ('pro', 'Pro', 50000, 5000000, 49000000, true)
       ON CONFLICT (code) DO UPDATE
       SET name = EXCLUDED.name,
           api_calls_limit = EXCLUDED.api_calls_limit,
           tokens_limit = EXCLUDED.tokens_limit,
           price_micros = EXCLUDED.price_micros,
           is_purchasable = EXCLUDED.is_purchasable`
    );

    await client.query(
      `INSERT INTO tenants (id, name, email, plan_code)
       VALUES ($1, 'Demo Free Co', 'free@demo.example.com', 'free')
       ON CONFLICT (email) DO UPDATE
       SET name = EXCLUDED.name, plan_code = EXCLUDED.plan_code, updated_at = now()`,
      [FREE_TENANT_ID]
    );

    await client.query(
      `INSERT INTO tenants (id, name, email, plan_code)
       VALUES ($1, 'Demo Pro Co', 'pro@demo.example.com', 'pro')
       ON CONFLICT (email) DO UPDATE
       SET name = EXCLUDED.name, plan_code = EXCLUDED.plan_code, updated_at = now()`,
      [PRO_TENANT_ID]
    );

    await client.query(
      `INSERT INTO subscriptions (
         tenant_id, stripe_customer_id, stripe_subscription_id, plan_code, status, current_period_end
       ) VALUES ($1, 'cus_seed_demo_pro', 'sub_seed_demo_pro', 'pro', 'active', now() + interval '1 month')
       ON CONFLICT (tenant_id) DO UPDATE
       SET stripe_customer_id = EXCLUDED.stripe_customer_id,
           stripe_subscription_id = EXCLUDED.stripe_subscription_id,
           plan_code = EXCLUDED.plan_code,
           status = EXCLUDED.status,
           current_period_end = EXCLUDED.current_period_end,
           updated_at = now()`,
      [PRO_TENANT_ID]
    );

    await client.query('COMMIT');
    console.log('Seed completed: 2 plans, 2 demo tenants.');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

seed().catch((error) => {
  console.error('Seed failed:', error.message);
  process.exit(1);
});
