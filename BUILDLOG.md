# Build Log

Honest log of how this capstone was built, where AI tooling helped, where it got things wrong, and what was changed during verification.

## Timeline and phases

### Phase 1 — Design, specs, and foundation (`2026-11-14` – `2026-11-22`)

- **Where AI helped:** Converting the FlyRank capstone brief into a structured living specification under `specs/` (contracts, ADRs `0001`–`0004`, data model, API surface, and delivery gates), writing the ordered SQL migration runner (`scripts/run-migration.js`), idempotent seed (`scripts/seed.js`), and fixing the initial broken `Dockerfile` entrypoint (`node server.js` → `node src/server.js`).
- **Where AI was wrong:**
  1. `db/migrations/202611140002_usage.sql` placed a column check `CHECK (api_calls > 0)` directly on `usage_events.api_calls`, contradicting the table's own `chk_usage_type_check` rule that `ai_tokens` rows store `api_calls = 0`. It also duplicated the `stripe_events` DDL that belonged in `202611140003_stripe.sql`.
  2. `scripts/run-migration.js` recorded MD5 checksums in `schema_migrations` but never compared them on re-run to detect checksum drift.
  3. `src/middleware/tenant.js` queried `pg` directly instead of using a repository, breaking the documented `route → controller → service → repository` layering, and `src/routes/usage.routes.js` skipped the controller layer.
- **What changed:**
  - Added `db/migrations/202611220005_usage_event_constraint_fix.sql` (without editing the applied migration) to replace `api_calls > 0` with `api_calls >= 0`.
  - Updated `scripts/run-migration.js` to detect and fail on checksum drift for applied migrations.
  - Extracted `src/repositories/tenant.repository.js` and `src/controllers/usage.controller.js`, and switched `src/middleware/request-id.js` from `Math.random()` to `crypto.randomUUID()` with safe-header validation.

### Phase 2 — Metering, quota enforcement, and pricing (`2026-11-22` & `2026-12-16` audit)

- **Where AI helped:** Implementing the single-transaction claim-first idempotency pattern (`INSERT … ON CONFLICT DO NOTHING`), deterministic JSON serialization (`src/lib/stable-json.js`) so replays stay byte-identical despite `jsonb` key ordering, and pure `BigInt` micro-dollar pricing (`src/config/pricing.js`).
- **Where AI was wrong:**
  1. **Cross-quota downgrade bug (`reserveQuota` / `quotaRejection`):** `src/repositories/usage.repository.js` checked BOTH `api_calls_used + delta <= limit` AND `tokens_used + delta <= limit` even when the other delta was `0`. Combined with `quotaRejection` defaulting to `'tokens'` whenever `apiExceeded` was false, a downgraded Free tenant with `1,500` API calls and `0` tokens requesting `100` tokens received `429` claiming `"Monthly token quota exceeded: 0 of 100000 used, 100 requested"`.
  2. **Duplicate alerts:** `plan_mismatch` (`TEN-006`) was logged twice per request (in `tenant.js` and again in `metering.js`/`usage-reporting.js`).
  3. **Unsafe JS `Number` sum in reporting:** `src/services/usage-reporting.js` converted `BigInt` sums with `Number(BigInt(...))` without checking `Number.MAX_SAFE_INTEGER` and added the two amounts as JS numbers.
  4. **Test-runner count distortion:** `npm test` ran `node --test --test-concurrency=1` without a glob, so `test/helpers/database.js` and `test/helpers/http.js` were counted as 2 passing tests, and `EVIDENCE.md` misstated the skipped-run counts (`32/18` instead of actual `29/21`).
- **What changed:**
  - Guarded each quota predicate in `reserveQuota` with `delta = 0 OR ...` and aligned `quotaRejection` with the requested usage type.
  - Exported `toSafeInteger` from `src/config/pricing.js` and switched `usage-reporting.js` / `metering.js` to `BigInt` addition + safe-integer conversion.
  - Deduplicated `plan_mismatch` alerts to `src/middleware/tenant.js`.
  - Restricted `npm test` in `package.json` to `test/*.test.js` and added regression tests for 6-way concurrent 999/1,000 races, downgraded cross-quota requests, malformed JSON, and post-upgrade replay fidelity.

### Phase 3 — Stripe test-mode billing (`2026-12-16`)

- **Where AI helped:** Designing and implementing `src/config/stripe.js`, `src/validators/billing.js`, `src/repositories/subscription.repository.js`, `src/services/billing.service.js`, `src/services/stripe-events.service.js`, billing/webhook controllers and routes, and acceptance tests using the real Stripe SDK HMAC-SHA256 webhook signature verifier (`stripe.webhooks.generateTestHeaderString` + `constructEvent`).
- **Where AI had to reconcile a spec tension:** The billing spec originally mentioned persisting `stripe_customer_id` into `subscriptions` during Checkout while simultaneously requiring `BILL-002` ("Creating a session shall not alter `tenants.plan_code` or `subscriptions`"). Writing an `incomplete` subscription row during Checkout would immediately break `TEN-004` and trigger `402` on the Free tenant's next billable call before Checkout finished.
- **What changed:** Checkout resolves or creates the Stripe customer without touching `subscriptions` or `tenants`; only verified webhooks mutate `subscriptions` and `tenants.plan_code`. On `customer.subscription.deleted`, both `subscriptions.plan_code` and `tenants.plan_code` are set to `'free'` (with `status = 'canceled'`) so `COALESCE(s.plan_code, t.plan_code)` immediately reports Free limits while keeping counters intact.

### Phase 4 — Period-close job and finalization (`2026-11-22` & `2026-12-16`)

- **Where AI was wrong:**
  1. `scripts/jobs/close-periods.js` omitted `DISTINCT` in `tenantsWithActivity`, causing a tenant with N events in a closed period to be closed N times in a row.
  2. `closeTenant` snapshotted `tenants.plan_code` instead of `COALESCE(s.plan_code, t.plan_code)`, ignoring `TEN-006`.
  3. `ATTEMPTS = 3` made the third delay in `BASE_DELAYS_MS = [250, 1000, 4000]` unreachable, and the failure/alert path had zero test coverage.
  4. `specs/overview.md` and `specs/delivery/plan.md` had gone stale after Phase 2 landed, and `capstone.yaml` + `BUILDLOG.md` were missing.
- **What changed:** Fixed all three defects in `scripts/jobs/close-periods.js`, added a multi-event + fault-injected retry/alert test in `test/acceptance.test.js`, added `capstone.yaml` and `BUILDLOG.md`, and reconciled all specs and `EVIDENCE.md`.

## Honest verification gaps

- **Hosted Stripe Dashboard Checkout UI & `stripe login`/`stripe listen`:** Stripe does not support account registration in the Philippines. All Checkout and webhook flows — including real `stripe@14.25.0` SDK HTTP calls (`apiVersion: '2023-10-16'`) and raw-body HMAC-SHA256 verification — are verified both in `test/billing.acceptance.test.js` (`MockStripeHttpClient`) and live against `node src/server.js` + PostgreSQL via `scripts/probes/stripe-billing-probe.js`.
- **Docker build & `docker compose up -d db`:** Verified on `2026-12-23` (`node:20-alpine` app container with `.dockerignore` + `postgres:16-alpine` compose DB, `78/78` tests passing; see `EVIDENCE.md`).
