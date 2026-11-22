const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { Pool } = require('pg');

const ROOT = path.join(__dirname, '..', '..');
const FREE_TENANT_ID = '11111111-1111-4111-8111-111111111111';
const PRO_TENANT_ID = '22222222-2222-4222-8222-222222222222';

function enabled() {
  return Boolean(process.env.TEST_DATABASE_URL);
}

function runScript(script) {
  execFileSync(process.execPath, [path.join(ROOT, script)], {
    cwd: ROOT,
    env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
    stdio: 'pipe'
  });
}

function prepareDatabase() {
  runScript('scripts/run-migration.js');
  runScript('scripts/seed.js');
}

function createPool() {
  return new Pool({ connectionString: process.env.TEST_DATABASE_URL });
}

async function resetUsageState(pool) {
  await pool.query(`
    TRUNCATE usage_events, idempotency_keys, tenant_period_usage,
             usage_period_snapshots, subscriptions, stripe_events
    RESTART IDENTITY CASCADE
  `);

  await pool.query(`UPDATE tenants SET plan_code = 'free' WHERE id = $1`, [FREE_TENANT_ID]);
  await pool.query(`UPDATE tenants SET plan_code = 'pro' WHERE id = $1`, [PRO_TENANT_ID]);

  await pool.query(
    `INSERT INTO subscriptions (
       tenant_id, stripe_customer_id, stripe_subscription_id, plan_code, status, current_period_end
     ) VALUES ($1, 'cus_seed_demo_pro', 'sub_seed_demo_pro', 'pro', 'active', now() + interval '1 month')`,
    [PRO_TENANT_ID]
  );
}

module.exports = {
  FREE_TENANT_ID,
  PRO_TENANT_ID,
  enabled,
  prepareDatabase,
  createPool,
  resetUsageState,
  runScript
};
