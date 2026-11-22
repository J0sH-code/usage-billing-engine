-- Migration: 202611140002_usage.sql
-- Creates usage events, idempotency keys, and period usage counters with checks and indexes.

-- ========================================
-- usage_events table
-- ========================================

CREATE TABLE IF NOT EXISTS usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('api_call','ai_tokens')),
  api_calls bigint NOT NULL DEFAULT 0 CHECK (api_calls > 0),
  input_tokens bigint NOT NULL DEFAULT 0,
  cached_input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  reasoning_tokens bigint NOT NULL DEFAULT 0,
  billable_quantity bigint NOT NULL CHECK (billable_quantity > 0),
  amount_micros bigint NOT NULL CHECK (amount_micros >= 0),
  pricing_version text NOT NULL,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  period_start date NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),

  -- Exactly-once guarantee: one event per (tenant_id, idempotency_key)
  UNIQUE (tenant_id, idempotency_key),

  -- Consistent type/quantity combinations:
  -- api_call: api_calls > 0 and zero tokens
  -- ai_tokens: api_calls = 0 and positive token sum
  CONSTRAINT chk_usage_type_check CHECK (
    (type = 'api_call' AND api_calls > 0 AND input_tokens = 0 AND cached_input_tokens = 0 AND output_tokens = 0 AND reasoning_tokens = 0)
    OR
    (type = 'ai_tokens' AND api_calls = 0 AND (input_tokens + cached_input_tokens + output_tokens + reasoning_tokens) > 0)
  ),

  -- Non-negative money and quantities
  CONSTRAINT chk_amount_nonnegative CHECK (amount_micros >= 0),
  CONSTRAINT chk_billable_positive CHECK (billable_quantity > 0)
);

-- Index for rollup by tenant and period
CREATE INDEX IF NOT EXISTS idx_usage_events_tenant_period ON usage_events (tenant_id, period_start);

-- Index for debugging by descending creation time
CREATE INDEX IF NOT EXISTS idx_usage_events_created_desc ON usage_events (tenant_id, created_at DESC);

-- ========================================
-- idempotency_keys table
-- ========================================

CREATE TABLE IF NOT EXISTS idempotency_keys (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key text NOT NULL,
  request_hash text NOT NULL,
  usage_event_id uuid NOT NULL REFERENCES usage_events(id) ON DELETE CASCADE,
  response_status integer NOT NULL,
  response_body jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (tenant_id, key)
);

-- ========================================
-- tenant_period_usage table
-- ========================================

CREATE TABLE IF NOT EXISTS tenant_period_usage (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  period_start date NOT NULL,
  api_calls_used bigint NOT NULL DEFAULT 0 CHECK (api_calls_used >= 0),
  tokens_used bigint NOT NULL DEFAULT 0 CHECK (tokens_used >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),

  PRIMARY KEY (tenant_id, period_start)
);

-- ========================================
-- stripe_events table
-- ========================================

CREATE TABLE IF NOT EXISTS stripe_events (
  id text PRIMARY KEY,
  type text NOT NULL,
  api_version text,
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing','processed','ignored','failed')),
  payload jsonb NOT NULL,
  error text,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

-- Index for operator inspection
CREATE INDEX IF NOT EXISTS idx_stripe_events_status_received ON stripe_events (status, received_at);