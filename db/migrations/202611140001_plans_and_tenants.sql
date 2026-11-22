-- Migration: 202611140001_plans_and_tenants.sql
-- Creates the plans and tenants tables with seeded data.

-- ========================================
-- plans table (closed catalogue)
-- ========================================

CREATE TABLE IF NOT EXISTS plans (
  code text PRIMARY KEY NOT NULL,
  name text NOT NULL,
  api_calls_limit bigint NOT NULL CHECK (api_calls_limit > 0),
  tokens_limit bigint NOT NULL CHECK (tokens_limit > 0),
  price_micros bigint NOT NULL CHECK (price_micros >= 0),
  stripe_price_id text,
  is_purchasable boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Insert the two catalogue plans.
-- free: 1,000 calls, 100,000 tokens, $0, not purchasable
-- pro: 50,000 calls, 5,000,000 tokens, $49.00/month, purchasable
INSERT INTO plans (code, name, api_calls_limit, tokens_limit, price_micros, stripe_price_id, is_purchasable)
VALUES (
  'free',
  'Free',
  1000,
  100000,
  0,
  NULL,
  false
) ON CONFLICT (code) DO UPDATE
  SET name = EXCLUDED.name,
      api_calls_limit = EXCLUDED.api_calls_limit,
      tokens_limit = EXCLUDED.tokens_limit,
      price_micros = EXCLUDED.price_micros,
      is_purchasable = EXCLUDED.is_purchasable,
      created_at = now();

INSERT INTO plans (code, name, api_calls_limit, tokens_limit, price_micros, stripe_price_id, is_purchasable)
VALUES (
  'pro',
  'Pro',
  50000,
  5000000,
  49000000,
  NULL,
  true
) ON CONFLICT (code) DO UPDATE
  SET name = EXCLUDED.name,
      api_calls_limit = EXCLUDED.api_calls_limit,
      tokens_limit = EXCLUDED.tokens_limit,
      price_micros = EXCLUDED.price_micros,
      is_purchasable = EXCLUDED.is_purchasable,
      created_at = now();

-- ========================================
-- tenants table
-- ========================================

CREATE TABLE IF NOT EXISTS tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  plan_code text NOT NULL REFERENCES plans(code) DEFAULT 'free',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Comment: tenants.plan_code is written only by the seed and verified Stripe webhook handlers.
-- No request body, query parameter, or header may set a plan directly.