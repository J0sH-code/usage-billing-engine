# Handoff: implementation & verification → final review / live Stripe CLI pass

**Date:** 2026-12-16
**Scope:** Phases 1–4 complete in code and automated tests (`TEN-*`, `MET-*`, `QTA-*`, `COST-*`, `BILL-*`, `USG-*`, `PLAT-*`)
**State:** done (automated verification 69/69; live Stripe CLI & Docker engine run pending host setup)

## Why this handoff exists

All reopened audit defects from [2026-12-16-repo-audit.md](2026-12-16-repo-audit.md), all Phase 3 Stripe billing requirements (`BILL-001`…`BILL-012`), and the missing Layer 1 submission pack files (`capstone.yaml`, `BUILDLOG.md`) have been implemented and verified. This handoff supersedes the audit handoff and records the exact remaining environment-only manual checks.

## Load these first

1. [AGENTS.md](../../AGENTS.md)
2. [specs/README.md](../README.md)
3. [EVIDENCE.md](../../EVIDENCE.md)
4. [specs/delivery/plan.md](../delivery/plan.md) and [specs/delivery/traceability.md](../delivery/traceability.md)

## What is true now

Verified after the final code edit on `2026-12-16` (Node `v24.11.1`, npm `11.6.2`, PostgreSQL `18.4`):

- **Full test suite:** `TEST_DATABASE_URL=... npm test` → **69/69 passing, 0 failed, 0 skipped** (~8.2 s).
- **Unit-only suite:** `npm test` → **34 passing, 35 skipped, 0 failed** (~1.8 s), with `test/*.test.js` glob preventing helper files from inflating counts.
- **Audit defects resolved & regression-tested:**
  - `reserveQuota` (`src/repositories/usage.repository.js`) and `quotaRejection` (`src/services/metering.js`) fixed for downgraded cross-quota requests; 6-way concurrent `999/1,000` race verified (`1×201`, `5×429`).
  - `scripts/jobs/close-periods.js` fixed (`SELECT DISTINCT`, `COALESCE(s.plan_code, t.plan_code)`, `ATTEMPTS = 4` covering all 3 backoff delays `[250, 1000, 4000]`) and fault-tested for alert logging & failure count.
  - Layering cleaned: extracted `src/repositories/tenant.repository.js` and `src/controllers/usage.controller.js`; deduplicated `plan_mismatch` alerts; switched `request-id.js` to `crypto.randomUUID()` + header validation; added `BigInt` + `toSafeInteger` sum guards in `usage-reporting.js`; added LF-normalized checksum drift detection to `scripts/run-migration.js`.
- **Stripe billing implemented (`BILL-001`…`BILL-012`):**
  - `src/config/stripe.js`, `src/config/env.js` (`BILL-008` startup `sk_live_` refusal verified: exit `1`, no secret leaked), `src/validators/billing.js`, `src/repositories/subscription.repository.js`, `src/services/billing.service.js`, `src/services/stripe-events.service.js`, `src/controllers/{billing,webhook}.controller.js`, `src/routes/{billing,webhook}.routes.js`, and `POST /webhooks/stripe` raw-body mount before `express.json()` in `src/app.js`.
  - All 15 billing unit + DB acceptance tests pass using real Stripe SDK HMAC-SHA256 signature verification over raw HTTP bytes.
- **Submission pack complete:** `README.md`, `capstone.yaml`, `EVIDENCE.md`, `BUILDLOG.md`, and `.env.example` all present and reconciled.
- **Live `node src/server.js` smoke probe:** Verified `GET /health` (`200`), `POST /v1/usage` (`201`, `6750 µ$`), verbatim replay (`201`, `Idempotency-Replayed: true`), `GET /v1/usage` (`totalAmountMicros: 6750`), unconfigured `POST /v1/billing/checkout` & `POST /webhooks/stripe` (`503 billing_not_configured`), and `node scripts/jobs/close-periods.js` (`complete`, exit `0`).

## What is not true yet

- **Live Stripe CLI (`stripe listen` / `stripe trigger`) & hosted Checkout UI:** Not executed on this machine (Stripe CLI not installed and no test-mode Stripe keys in `.env`).
- **Docker build & `docker compose up -d db`:** Not executed on this machine because Docker Desktop's Linux engine was stopped (`//./pipe/dockerDesktopLinuxEngine` unavailable).
- **`COST-005` runtime rate change, `USG-003` concurrent read/write race, and `QTA-005`/`USG-005` clock-injected HTTP rollover:** Reviewed by design / unit-tested, not exercised via live runtime fault/clock injection.

## Decisions taken

- 2026-12-16: Checkout resolves/creates the Stripe customer without inserting into `subscriptions`, preserving `BILL-002` and `TEN-004` ([stripe-billing spec](../features/stripe-billing/spec.md)).
- 2026-12-16: `customer.subscription.deleted` sets both `subscriptions.plan_code` and `tenants.plan_code` to `'free'` (retaining `status = 'canceled'` and usage counters) so `COALESCE(s.plan_code, t.plan_code)` immediately returns Free limits ([stripe-billing spec](../features/stripe-billing/spec.md)).
- 2026-12-16: `scripts/run-migration.js` compares LF-normalized MD5 checksums (with raw fallback) so Windows CRLF checkouts do not false-trigger drift against LF-applied databases.

## Open questions

Open questions Q1–Q14 from [2026-11-14-brief-intake.md](2026-11-14-brief-intake.md) remain unchanged and documented in `README.md`.

## Next actions

1. Start Docker Desktop on a reviewer/dev machine and run `docker compose up -d db` + `docker build .` to verify containerization end-to-end.
2. Add test-mode `STRIPE_SECRET_KEY` (`sk_test_...`), `STRIPE_WEBHOOK_SECRET` (`whsec_...` from `stripe listen --forward-to localhost:3000/webhooks/stripe`), and `STRIPE_PRICE_ID_PRO` (`price_...`) into `.env` (never committed), complete one test Checkout with card `4242 4242 4242 4242`, replay the event via `stripe trigger`, and append the redacted CLI transcript to `EVIDENCE.md`.

## Do not

- Do not commit `.env`, any real `sk_test_`/`whsec_`, or any `sk_live_` key.
- Do not edit applied SQL files in `db/migrations/`.

## Handoff contract

```text
Role: orchestrator + platform + metering + pricing + billing + verification → reviewer / live-CLI operator
Requirement IDs: TEN-001…008, MET-001…010, QTA-001…009, COST-001…008, BILL-001…012, USG-001…008, PLAT-001…010
State: done (automated 69/69); live Stripe CLI & Docker engine run pending host environment
Changed: src/, scripts/, test/, package.json, capstone.yaml, BUILDLOG.md, README.md, EVIDENCE.md, specs/
Verified: 69/69 full npm test with PostgreSQL 18.4, 34/35 unit-only npm test, migrate x2, seed x2, live HTTP server probes, BILL-008 startup exit-1 check, secret & float scans
Not verified: live Stripe CLI/hosted Checkout (no CLI/keys locally), Docker build/compose (Docker Desktop engine stopped), COST-005 runtime rate change, USG-003 read/write race
Blocked by: host Docker Desktop stopped; local Stripe CLI + test-mode credentials not configured
Next: start Docker Desktop + configure test-mode Stripe CLI to append live CLI/Docker transcripts if desired, then commit & push to the public GitHub repo
```
