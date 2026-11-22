-- Migration: 202611220005_usage_event_constraint_fix.sql
-- The original column check required api_calls > 0, which contradicts the
-- agreed type constraint (ai_tokens stores api_calls = 0). Replace it with a
-- non-negative check; chk_usage_type_check still enforces the type/quantity
-- combinations from the data model.

ALTER TABLE usage_events DROP CONSTRAINT IF EXISTS usage_events_api_calls_check;

ALTER TABLE usage_events
  ADD CONSTRAINT usage_events_api_calls_nonnegative CHECK (api_calls >= 0);
