-- Migration: 202611140004_period_snapshots.sql
-- Creates the usage_period_snapshots table for immutable period close snapshots.

-- ========================================
-- usage_period_snapshots table
-- ========================================

CREATE TABLE IF NOT EXISTS usage_period_snapshots (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  plan_code text NOT NULL,
  api_calls_used bigint NOT NULL,
  tokens_used bigint NOT NULL,
  api_calls_amount_micros bigint NOT NULL,
  tokens_amount_micros bigint NOT NULL,
  total_amount_micros bigint NOT NULL,
  pricing_versions text[] NOT NULL DEFAULT '{}',
  closed_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (tenant_id, period_start)
);