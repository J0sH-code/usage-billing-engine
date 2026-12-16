# Handoff: audit / verification → implementation (Platform, Metering, Billing, Verification)

**Date:** 2026-12-16
**Scope:** Full repository audit against the FlyRank Capstone Brief and `specs/` (Phases 1–4; `TEN-*`, `MET-*`, `QTA-*`, `COST-*`, `BILL-*`, `USG-*`, `PLAT-*`)
**State:** in progress (Phase 1 mostly done; Phase 2 & Phase 4 reopened for verified defects; Phase 3 not started)

## Why this handoff exists

A full code review, test execution, and adversarial probe audit was run on 2026-12-16 against the FlyRank Capstone Brief and the repository's own specifications. While core metering, pricing, tenancy, and basic reporting pass the existing 50-item test suite, the audit uncovered reproducible defects in quota enforcement and the period-close job, confirmed that Stripe billing and two Layer 1 submission pack files (`capstone.yaml`, `BUILDLOG.md`) are completely missing, and reconciled several stale specification documents (`overview.md`, `delivery/plan.md`, `delivery/traceability.md`, `features/stripe-billing/spec.md`, `features/quota-enforcement/spec.md`, `features/usage-reporting/spec.md`, `specs/README.md`).

## Load these first

1. [AGENTS.md](../../AGENTS.md)
2. [specs/README.md](../README.md)
3. [specs/delivery/plan.md](../delivery/plan.md) and [specs/delivery/traceability.md](../delivery/traceability.md)
4. [specs/coordination/contracts.md](../coordination/contracts.md), [specs/api.md](../api.md), [specs/data/model.md](../data/model.md)
5. Reopened / pending feature specs:
   - [quota-enforcement](../features/quota-enforcement/spec.md)
   - [usage-reporting](../features/usage-reporting/spec.md)
   - [stripe-billing](../features/stripe-billing/spec.md)

## What is true now

All checks below ran on 2026-12-16 using Node.js `v24.11.1`, npm `11.6.2`, and local PostgreSQL `18.4` (`.pgdata` on `127.0.0.1:5433`):

- **Migrations & seed (Gate 1):** `node scripts/run-migration.js` ran twice cleanly (`0 applied, 5 already present`); `node scripts/seed.js` ran twice cleanly (`Seed completed: 2 plans, 2 demo tenants.`).
- **Existing test suite:** `TEST_DATABASE_URL=... node --test --test-concurrency=1` passed `50/50` (`0 fail, 0 skipped`, ~5.5 s). Note: 2 of the 50 items are empty helper files (`test/helpers/database.js`, `test/helpers/http.js`), so there are 27 unit tests + 21 DB acceptance tests = 48 real tests.
- **Additional behavioral probes verified passing on 2026-12-16:**
  - **Concurrent quota boundary race (`ADR-0004`):** 6 parallel `POST /v1/usage` requests with distinct keys at `999/1000` API calls produced `[201, 429, 429, 429, 429, 429]`, `usage_events = 1`, `api_calls_used = 1000`.
  - **Replay fidelity after plan upgrade (`MET-003`):** Replaying a Free-era key after upgrading the tenant to Pro returned `201`, `Idempotency-Replayed: true`, and byte-identical JSON.
  - **Malformed JSON & empty body (`PLAT-002`):** `{not valid json` returned `400 malformed_json` echoing `X-Request-Id`; empty body returned `422 validation_failed`.
- **Secrets & float hygiene:** `git grep` found no committed Stripe keys/secrets and no `parseFloat`/`toFixed` in `src/` or `scripts/`. `.env`, `.pgdata`, and `server.log` are not tracked by git.

## What is not true yet

### Verified broken / defective

1. **Cross-quota downgrade bug (`QTA-003`, `QTA-006`, `QTA-007`):**
   - `src/repositories/usage.repository.js` (`reserveQuota`) enforces BOTH `api_calls_used + delta <= limit` AND `tokens_used + delta <= limit` even when the other delta is `0`.
   - `src/services/metering.js` (`quotaRejection`) checks `apiExceeded` and otherwise defaults to `'tokens'`.
   - **Reproduced 2026-12-16:** A Free tenant with `api_calls_used = 1500, tokens_used = 0` requesting `100` `ai_tokens` received `429` with `"Monthly token quota exceeded: 0 of 100000 used, 100 requested"` and `remaining: 100000`. Reverse (`tokens_used = 150000, api_calls_used = 0` requesting `1` `api_call`) returned `429` with `"Monthly token quota exceeded: 150000 of 100000 used, 0 requested"`.
2. **Period-close job defects (`USG-004`, `PLAT-003`, `TEN-006`):**
   - `scripts/jobs/close-periods.js` (`tenantsWithActivity`) lacks `DISTINCT`: 3 events for 1 tenant returned 3 duplicate tenant IDs and executed 3 snapshot writes.
   - `closeTenant` queries `t.plan_code` instead of `COALESCE(s.plan_code, t.plan_code)`: a Pro tenant with a `free` subscription was snapshotted as `plan_code: 'pro'`.
   - `ATTEMPTS = 3` with `BASE_DELAYS_MS = [250, 1000, 4000]` never sleeps for `4000` ms (only 2 retries instead of 3).
   - Retry/failure/alert/non-zero-exit path has no automated test.
3. **Test runner & evidence discrepancies:**
   - `test/helpers/database.js` does not load `.env` (`dotenv`), so plain `npm test` skips all 21 DB acceptance tests unless `TEST_DATABASE_URL` is manually exported in the shell.
   - `node --test` discovers `test/helpers/database.js` and `test/helpers/http.js` as test files (inflating counts to 50).
   - `EVIDENCE.md` inaccurately states "32 unit assertions and skips 18 database-backed checks" (actual: 29 pass including 2 helper files, 21 skipped).
4. **Layering & minor contract gaps (`PLAT-001`, `COST-001`):**
   - `src/middleware/tenant.js` queries `pg` (`pool.query`) directly instead of delegating to a repository, and `src/routes/usage.routes.js` has no controller layer.
   - `plan_mismatch` (`TEN-006`) logs twice per request (once in `tenant.js`, once in `metering.js` or `usage-reporting.js`).
   - `src/services/usage-reporting.js` adds `apiCallsAmount + tokensAmount` as JS `Number` without a `BigInt` safe-integer guard (unlike `pricing.js`).
   - `src/middleware/request-id.js` uses `Math.random()` instead of `crypto.randomUUID()` and echoes arbitrary `X-Request-Id` without validation.
   - `stripe_events` DDL is duplicated in both `202611140002_usage.sql` and `202611140003_stripe.sql` (do not edit applied migrations; note only).

### Missing (blocking capstone evaluation)

1. **Stripe billing (`BILL-001` … `BILL-012`, Brief PROBE 3 & PROBE 4):**
   - `POST /v1/billing/checkout` → currently `404 not_found`.
   - `POST /webhooks/stripe` → currently `404 not_found`; raw-body middleware before `express.json()` is absent.
   - `BILL-008` startup guard refusing `sk_live_` keys → confirmed absent (`PROBE_LIVE_KEY_REFUSED: false`).
   - No Stripe client factory, billing controller/service/repository, event handlers, or mocked billing tests.
2. **Layer 1 Submission Pack files (Brief Section 10 & 12):**
   - `capstone.yaml` — missing (machine-checkable manifest with `run:`, `seed:`, `test:`, `base_url:`, and endpoint paths `/v1/usage`, `/v1/billing/checkout`, `/webhooks/stripe`).
   - `BUILDLOG.md` — missing (AI-usage log required by Brief Section 3 & 10).
3. **Unverified areas:**
   - Docker image build (`Dockerfile`) and `docker compose up -d db` (Docker daemon unavailable / requires elevation on this host).
   - Stripe CLI end-to-end test-mode Checkout & webhook replay (Stripe CLI not installed on this host).
   - `COST-005` (runtime rate-change immutability), `USG-003` (concurrent read/write race), `QTA-005`/`USG-005` (clock-injected month rollover request).

## Decisions taken

- 2026-12-16: Reopened `Quota enforcement` and `Usage reporting` to `In progress` in `specs/README.md` and their owning feature specs rather than leaving known defects marked `Done` (per [constitution](../constitution.md) working agreements).
- 2026-12-16: Left application code (`src/`, `scripts/`, `db/`, `test/`) untouched during this audit so fixes proceed under explicit requirement IDs and role ownership.

## Open questions

All open questions Q1–Q14 from [2026-11-14-brief-intake.md](2026-11-14-brief-intake.md) remain unchanged.

## Next actions

1. **Metering engineer (`QTA-002`, `QTA-003`, `QTA-006`, `QTA-007`):** Fix `reserveQuota` in `src/repositories/usage.repository.js` so `api_call` only checks `api_calls_used + delta <= apiCallsLimit` and `ai_tokens` only checks `tokens_used + delta <= tokensLimit` (or guard each predicate with `delta = 0 OR ...`), update `quotaRejection` in `src/services/metering.js`, and add regression tests for both downgraded cross-quota cases plus the 6-way concurrent 999/1000 race.
2. **Platform engineer (`USG-004`, `PLAT-001`, `PLAT-003`, `BILL-008`):** Fix `scripts/jobs/close-periods.js` (`SELECT DISTINCT`, `COALESCE(s.plan_code, t.plan_code)`, align `ATTEMPTS` with 3 retries `[250, 1000, 4000]`), add a fault-injected failure/alert/exit-code test, add the `sk_live_` startup refusal guard (`BILL-008`), move `tenant.js` SQL into a repository, and fix `npm test` helper discovery / `.env` loading.
3. **Pricing engineer (`COST-001`, `USG-007`):** Guard `BigInt` addition and `MAX_SAFE_INTEGER` conversion in `src/services/usage-reporting.js`.
4. **Billing engineer (`BILL-001` … `BILL-012`):** Implement Stripe client factory, `POST /v1/billing/checkout`, raw-body `POST /webhooks/stripe` mounted before `express.json()`, signature verification, `stripe_events` dedupe, all three event handlers, and mocked `node:test` suites covering every `BILL-*` requirement.
5. **Verification engineer & Orchestrator (Phase 4 / Gate 4):** Author `capstone.yaml` and `BUILDLOG.md`, run Stripe CLI probes (PROBE 3 & 4) + Docker verification on a clean machine, update `EVIDENCE.md` (correcting test counts and adding new transcripts), and update `README.md`.

## Do not

- Do not edit any already-applied SQL file under `db/migrations/`.
- Do not weaken any assertion in `test/` to hide a defect.
- Do not commit `.env`, live Stripe keys, or real test keys/secrets.
- Do not claim PROBE 3 or PROBE 4 pass until verified against real code and recorded in `EVIDENCE.md`.

## Handoff contract

```text
Role: orchestrator / verification-engineer → platform, metering, pricing, billing
Requirement IDs: QTA-002/003/006/007, USG-004, PLAT-001/003/010, BILL-001…012, COST-001
State: in progress (audit complete; implementation fixes & Phase 3 pending)
Changed: specs/README.md, specs/overview.md, specs/delivery/plan.md, specs/delivery/traceability.md, specs/features/quota-enforcement/spec.md, specs/features/usage-reporting/spec.md, specs/features/stripe-billing/spec.md, specs/handoffs/README.md, specs/handoffs/2026-12-16-repo-audit.md
Verified: migrations x2, seed x2, 50/50 node:test with TEST_DATABASE_URL on PostgreSQL 18.4, 29/50 without TEST_DATABASE_URL (21 skipped), secret scan, float scan, and 7 adversarial behavioral probes
Not verified: Docker build / docker compose up, Stripe CLI live test-mode Checkout & webhook replay, close-periods failure fault injection, COST-005 runtime rate change, USG-003 concurrent read/write
Blocked by: Stripe billing unimplemented (BILL-001…012); Docker daemon & Stripe CLI unavailable in current environment
Next: fix the downgraded cross-quota bug and close-periods.js defects, then implement Phase 3 Stripe billing and add capstone.yaml + BUILDLOG.md
```
