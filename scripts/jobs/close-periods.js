#!/usr/bin/env node
'use strict';

/**
 * Period-close job (USG-004).
 *
 * For the most recently completed UTC month, writes one immutable snapshot per
 * tenant with activity. Safe to re-run: the upsert corrects a partial row.
 * Each tenant is retried with bounded exponential backoff; a final failure
 * emits a structured alert line and makes the process exit non-zero.
 */

require('dotenv').config();

const pool = require('../../src/config/database');
const { lastClosedPeriod } = require('../../src/services/period');

const BASE_DELAYS_MS = [250, 1000, 4000];
const ATTEMPTS = BASE_DELAYS_MS.length + 1; // 1 initial attempt + 3 retries (250ms, 1s, 4s)

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toBigIntString(value) {
  return BigInt(String(value ?? 0)).toString();
}

async function tenantsWithActivity(periodStart, dbPool = pool) {
  const { rows } = await dbPool.query(
    `SELECT DISTINCT t.id
     FROM tenants t
     LEFT JOIN usage_events e
       ON e.tenant_id = t.id AND e.period_start = $1
     LEFT JOIN tenant_period_usage u
       ON u.tenant_id = t.id AND u.period_start = $1
     WHERE e.id IS NOT NULL OR u.tenant_id IS NOT NULL
     ORDER BY t.id`,
    [periodStart]
  );
  return rows.map((row) => row.id);
}

async function closeTenant(tenantId, period, dbPool = pool) {
  const client = await dbPool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `SELECT COALESCE(s.plan_code, t.plan_code) AS plan_code,
              COALESCE(u.api_calls_used, 0) AS api_calls_used,
              COALESCE(u.tokens_used, 0) AS tokens_used,
              COALESCE(SUM(e.amount_micros) FILTER (WHERE e.type = 'api_call'), 0) AS api_calls_amount,
              COALESCE(SUM(e.amount_micros) FILTER (WHERE e.type = 'ai_tokens'), 0) AS tokens_amount,
              COALESCE(array_agg(DISTINCT e.pricing_version) FILTER (WHERE e.pricing_version IS NOT NULL), '{}') AS pricing_versions
       FROM tenants t
       LEFT JOIN subscriptions s
         ON s.tenant_id = t.id
       LEFT JOIN tenant_period_usage u
         ON u.tenant_id = t.id AND u.period_start = $2
       LEFT JOIN usage_events e
         ON e.tenant_id = t.id AND e.period_start = $2
       WHERE t.id = $1
       GROUP BY t.id, t.plan_code, s.plan_code, u.api_calls_used, u.tokens_used`,
      [tenantId, period.start]
    );

    const row = rows[0];
    if (!row) {
      await client.query('ROLLBACK');
      return;
    }

    const apiCallsAmount = toBigIntString(row.api_calls_amount);
    const tokensAmount = toBigIntString(row.tokens_amount);
    const total = (BigInt(apiCallsAmount) + BigInt(tokensAmount)).toString();

    await client.query(
      `INSERT INTO usage_period_snapshots (
         tenant_id, period_start, plan_code, api_calls_used, tokens_used,
         api_calls_amount_micros, tokens_amount_micros, total_amount_micros,
         pricing_versions, closed_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       ON CONFLICT (tenant_id, period_start) DO UPDATE
       SET plan_code = EXCLUDED.plan_code,
           api_calls_used = EXCLUDED.api_calls_used,
           tokens_used = EXCLUDED.tokens_used,
           api_calls_amount_micros = EXCLUDED.api_calls_amount_micros,
           tokens_amount_micros = EXCLUDED.tokens_amount_micros,
           total_amount_micros = EXCLUDED.total_amount_micros,
           pricing_versions = EXCLUDED.pricing_versions,
           closed_at = now()`,
      [
        tenantId,
        period.start,
        row.plan_code,
        toBigIntString(row.api_calls_used),
        toBigIntString(row.tokens_used),
        apiCallsAmount,
        tokensAmount,
        total,
        row.pricing_versions
      ]
    );

    await client.query('COMMIT');
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Keep the original failure.
    }
    throw error;
  } finally {
    client.release();
  }
}

async function run(now = new Date(), options = {}) {
  const {
    dbPool = pool,
    closeTenantFn = (id, p) => closeTenant(id, p, dbPool),
    baseDelaysMs = BASE_DELAYS_MS,
    sleepFn = sleep,
    logger = console
  } = options;

  const maxAttempts = baseDelaysMs.length + 1;
  const period = lastClosedPeriod(now);
  const tenantIds = await tenantsWithActivity(period.start, dbPool);
  logger.log(`close-periods: ${tenantIds.length} tenant(s) for ${period.start}..${period.end}`);

  let failures = 0;
  const alerts = [];

  for (const tenantId of tenantIds) {
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        await closeTenantFn(tenantId, period);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (attempt < maxAttempts) {
          const delay = baseDelaysMs[attempt - 1] * (1 + Math.random() * 0.2);
          await sleepFn(Math.round(delay));
        }
      }
    }

    if (lastError) {
      failures += 1;
      const alert = {
        level: 'alert',
        job: 'close-periods',
        tenantId,
        periodStart: period.start,
        error: lastError.message
      };
      alerts.push(alert);
      logger.error(JSON.stringify(alert));
      continue;
    }

    logger.log(`close-periods: snapshot written for ${tenantId}`);
  }

  return { period, tenants: tenantIds.length, failures, alerts };
}

if (require.main === module) {
  run()
    .then((summary) => {
      if (summary.failures > 0) {
        console.error(`close-periods: ${summary.failures} tenant(s) failed`);
        process.exitCode = 1;
      } else {
        console.log('close-periods: complete');
      }
    })
    .catch((error) => {
      console.error(JSON.stringify({
        level: 'alert',
        job: 'close-periods',
        error: error.message
      }));
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}

module.exports = { run, closeTenant, tenantsWithActivity, BASE_DELAYS_MS, ATTEMPTS };
