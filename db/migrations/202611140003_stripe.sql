-- Migration: 202611140003_stripe.sql
-- Creates subscriptions and stripe_events tables for Stripe integration.

-- ========================================
-- subscriptions table
-- ========================================

CREATE TABLE IF NOT EXISTS subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  stripe_customer_id text NOT NULL UNIQUE,
  stripe_subscription_id text UNIQUE,
  plan_code text NOT NULL REFERENCES plans(code),
  status text NOT NULL CHECK (status IN ('active','trialing','past_due','unpaid','canceled','incomplete','incomplete_expired','paused')),
  current_period_start timestamptz NULL,
  current_period_end timestamptz NULL,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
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