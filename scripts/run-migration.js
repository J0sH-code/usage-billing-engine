#!/usr/bin/env node
'use strict';

/**
 * Migration runner.
 *
 * Usage:
 *   node scripts/run-migration.js            # apply every pending migration
 *   node scripts/run-migration.js <file.sql> # apply one named migration
 *
 * Each file runs in its own transaction and is recorded in schema_migrations
 * with a checksum. Re-running is a no-op for already-applied files.
 */

require('dotenv').config();

const { Pool } = require('pg');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const migrationsDir = path.join(__dirname, '..', 'db', 'migrations');
const dbUrl = process.env.DATABASE_URL || process.env.TEST_DATABASE_URL;

if (!dbUrl) {
  console.error('ERROR: Neither DATABASE_URL nor TEST_DATABASE_URL is set.');
  process.exit(1);
}

const pool = new Pool({ connectionString: dbUrl });

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      checksum text NOT NULL
    )
  `);
}

async function appliedMigrations(client) {
  const { rows } = await client.query('SELECT filename, checksum FROM schema_migrations');
  return new Map(rows.map((row) => [row.filename, row.checksum]));
}

function checksumOf(sql) {
  return crypto.createHash('md5').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

async function applyMigration(client, filename, sql) {
  const checksum = checksumOf(sql);

  await client.query('BEGIN');
  try {
    await client.query(sql);
    await client.query(
      'INSERT INTO schema_migrations (filename, applied_at, checksum) VALUES ($1, now(), $2)',
      [filename, checksum]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const requested = process.argv[2];
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();

  const client = await pool.connect();
  try {
    await ensureMigrationsTable(client);
    const applied = await appliedMigrations(client);

    const targets = requested
      ? files.filter((file) => file === requested || file === `${requested}.sql`)
      : files;

    if (requested && targets.length === 0) {
      console.error(`Migration file not found: ${requested}`);
      process.exitCode = 1;
      return;
    }

    let appliedCount = 0;
    for (const file of targets) {
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      const normalizedChecksum = checksumOf(sql);
      const rawChecksum = crypto.createHash('md5').update(sql).digest('hex');
      if (applied.has(file)) {
        const recorded = applied.get(file);
        if (recorded !== normalizedChecksum && recorded !== rawChecksum) {
          throw new Error(`Checksum drift detected for already-applied migration: ${file}`);
        }
        console.log(`skip    ${file} (already applied)`);
        continue;
      }
      await applyMigration(client, file, sql);
      console.log(`applied ${file}`);
      appliedCount += 1;
    }

    console.log(`Done: ${appliedCount} applied, ${targets.length - appliedCount} already present.`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error('Migration failed:', error.message);
  process.exit(1);
});
