# Evidence

Every entry below comes from runs executed in this working tree on `2026-12-16` after the final code change.
Anything not exercised live is named explicitly in [Not verified](#not-verified).

## Environment

| Item | Value |
| --- | --- |
| Node.js | `v24.11.1` |
| npm | `11.6.2` |
| PostgreSQL | `PostgreSQL 18.4` on `127.0.0.1:5433` (`docker-compose.yml` pins PostgreSQL 16) |
| Databases | `usage_billing_engine` (dev), `usage_billing_test` (acceptance) |
| Full command | `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/usage_billing_test npm test` |
| Unit-only command | `npm test` |

Full test suite result (`TEST_DATABASE_URL` set):

```text
ℹ tests 69
ℹ suites 0
ℹ pass 69
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 8207.3854
```

Unit-only result (without `TEST_DATABASE_URL`):

```text
ℹ tests 69
ℹ suites 0
ℹ pass 34
ℹ fail 0
ℹ cancelled 0
ℹ skipped 35
ℹ todo 0
ℹ duration_ms 1778.3053
```

## Gate 1 — Setup, Migrations, Seed, Health

`node scripts/run-migration.js` ran twice (with cross-platform LF-normalized checksum drift detection):

```text
skip    202611140001_plans_and_tenants.sql (already applied)
skip    202611140002_usage.sql (already applied)
skip    202611140003_stripe.sql (already applied)
skip    202611140004_period_snapshots.sql (already applied)
skip    202611220005_usage_event_constraint_fix.sql (already applied)
Done: 0 applied, 5 already present.
```

`node scripts/seed.js` ran twice cleanly:

```text
Seed completed: 2 plans, 2 demo tenants.
Seed completed: 2 plans, 2 demo tenants.
```

Live `GET /health` against `node src/server.js`:

```json
{"status":"ok","service":"usage-billing-engine","database":"up","timestamp":"2026-12-16T04:02:37.020Z"}
```

## Metering — MET-001 … MET-010

| Requirement | Level | Check and observed result |
| --- | --- | --- |
| MET-001 | automated test | `test/validator.test.js` key bounds; `test/acceptance.test.js` missing `Idempotency-Key` → `400 invalid_idempotency_key`, 0 rows |
| MET-002 | automated test | Sequential + 6-way concurrent duplicates → all `201`, 1 `usage_events` row, 5 `Idempotency-Replayed: true` headers |
| MET-003 | automated test | Sequential replay AND replay after Free → Pro upgrade return identical raw bytes with `Idempotency-Replayed: true` |
| MET-004 | automated test | Same key with different quantity → `409 idempotency_key_reuse`, 1 event, counter unchanged |
| MET-005 | automated test | Worked token event stores `quantity: 2500`, `amountMicros: 6750`, `pricingVersion: "2026-11-v1"` |
| MET-006 | automated test | Unknown field (`planCode`), string quantity, negative token, malformed JSON → `422`/`400`, 0 writes |
| MET-007 | automated test | Quota-rejected key (`429`) retried after upgrade → `201`, 1 event |
| MET-008 | automated test | Same literal key `k-12345678` used by Free and Pro tenants → 2 distinct events |
| MET-009 | automated test | First-use body carries `usageEventId`, `amountMicros`, both quota blocks, `recordedAt` |
| MET-010 | automated test | Reordered JSON keys replay identically; changed token conflicts with `409` |

Live server transcript (`node src/server.js`, Pro tenant):

```text
POST /v1/usage  Idempotency-Key: live-probe-20261216-...
201 {"amountMicros":6750,"currency":"USD","periodEnd":"2027-01-01","periodStart":"2026-12-01",
     "pricingVersion":"2026-11-v1","quantity":2500,
     "quota":{"apiCalls":{"limit":50000,"remaining":50000,"used":0},
              "tokens":{"limit":5000000,"remaining":4997500,"used":2500}},
     "recordedAt":"2026-12-16T04:02:37.102Z","tenantId":"22222222-2222-4222-8222-222222222222",
     "type":"ai_tokens","usageEventId":"5de39b01-9f9b-4d91-80e9-8f1c5c2a4de2"}

Repeat with same key & payload:
201 replayed=true exactBytes=true
```

## Quota enforcement — QTA-001 … QTA-009

| Requirement | Level | Check and observed result |
| --- | --- | --- |
| QTA-001 | automated test | Pre-flight conditional counter reservation inside metering tx; rejections leave events & counters unchanged |
| QTA-002 | automated test | `999 + 1` → `201`; `1000 + 1` → `429`; 6 concurrent distinct requests at `999/1000` → `[201, 429, 429, 429, 429, 429]`, 1 event, counter `1000`; oversized `99,000 + 2,500` → `429` |
| QTA-003 | automated test | `429` includes `quotaType`, `used`, `limit`, `requested`, `remaining`, `resetsAt`, and positive `Retry-After` |
| QTA-004 | automated test | `past_due` subscription → `402 payment_required` (`quotaType: "subscription"`) before quota math |
| QTA-005 | unit + DB | `test/period.test.js` covers month edges, year rollover, leap year; counters keyed `(tenant_id, period_start)` |
| QTA-006 | automated test | Messages state quota, exact numbers, and reset time; downgraded cross-quota requests no longer emit false messages |
| QTA-007 | automated test | Upgrade at `1,000/1,000` allows next call without counter reset; downgraded tenant over one quota is still allowed on the under-limit quota and cleanly blocked on the over-limit quota |
| QTA-008 | automated test | Counters remain non-negative after oversized/rejected attempts; DB `CHECK >= 0` enforced |
| QTA-009 | automated test | 2,500-token event consumes 2,500 tokens |

## Cost calculation — COST-001 … COST-008

| Requirement | Level | Check and observed result |
| --- | --- | --- |
| COST-001 | automated test | Pure `BigInt` pricing + `toSafeInteger` rejects values above `Number.MAX_SAFE_INTEGER`; `usage-reporting.js` sums with `BigInt`; zero `parseFloat`/`toFixed` in `src/` and `scripts/` |
| COST-002 | review + test | Rates pinned solely in `src/config/pricing.js` (`2026-11-v1`) |
| COST-003 | automated test | Cached input `250 µ$` vs input `1,000 µ$` (25%); reasoning equals output (`3,000 µ$`) |
| COST-004 | automated test | `halfUp(1 × 1,250,000 / 1,000,000) = 1`; `halfUp(500,000 × 312,500 / 1,000,000) = 156,250` |
| COST-005 | design review | Read paths sum stored `amount_micros`, never re-price. **Gap:** no runtime rate-change test |
| COST-006 | automated test | `GET /v1/usage` `totalAmountMicros = 6950` (`200 + 6750`), equals SQL `SUM(amount_micros)` |
| COST-007 | automated test + live | Worked example (`1200/800/300/200`) = `6,750 µ$`; 1 API call = `200 µ$` |
| COST-008 | automated test | Plan list price is never added to `totalAmountMicros` |

## Stripe billing — BILL-001 … BILL-012

| Requirement | Level | Check and observed result |
| --- | --- | --- |
| BILL-001 | automated test (mocked Stripe API) | `POST /v1/billing/checkout` for `pro` returns `200` with `sessionId: "cs_test_..."`, `checkoutUrl`, `expiresAt`, passing `client_reference_id` and `metadata.{tenant_id, plan_code}`; `free` → `422 not_purchasable`; unknown → `404 unknown_plan` |
| BILL-002 | automated test | After Checkout creation, `GET /v1/usage` still reports `free` and `subscriptions` has `0` rows |
| BILL-003 | automated test (real Stripe SDK HMAC) | Raw-body route mounted before `express.json()`; forged or missing `Stripe-Signature` → `400 invalid_signature`, `stripe_events` count `0`, plan unchanged |
| BILL-004 | automated test (real Stripe SDK HMAC) | Replaying signed `checkout.session.completed` → `200 {"received":true,"duplicate":true}`, 1 `stripe_events` row (`processed`), 1 `subscriptions` row |
| BILL-005 | automated test (real Stripe SDK HMAC) | Signed `checkout.session.completed` flips Free → Pro; `GET /v1/usage` immediately reports `pro` (`50,000` calls / `5,000,000` tokens) |
| BILL-006 | automated test (real Stripe SDK HMAC) | Two distinct `customer.subscription.updated` event IDs leave 1 subscription row with latest status |
| BILL-007 | automated test (real Stripe SDK HMAC) | Forced handler exception → `500 internal_error`, `stripe_events.status = 'processing'`, state rolled back; retry → `200`, `status = 'processed'`. Unknown tenant → `200 ignored` (`reason: "unknown_tenant"`) + structured alert, 0 new tenants; unsupported event → `200 ignored` (`reason: "unsupported_event"`) |
| BILL-008 | unit test + startup probe | `STRIPE_SECRET_KEY=sk_live_... node -e "require('./src/app')"` exited `1` with `STRIPE_SECRET_KEY must be a Stripe test-mode key prefixed with "sk_test_". Live keys are refused.` (no secret leaked) |
| BILL-009 | unit + acceptance test | External redirect URL in non-production → `400 invalid_redirect_url` before any Stripe call; loopback HTTP/HTTPS accepted |
| BILL-010 | acceptance + live server | Unconfigured Stripe → `POST /v1/billing/checkout` and `POST /webhooks/stripe` both return `503 billing_not_configured` with 0 outbound calls |
| BILL-011 | automated test (real Stripe SDK HMAC) | Signed `customer.subscription.deleted` → `plan.code = "free"`, Free limits (`1,000`), `subscription.status = "canceled"`, existing usage counters (`3`) preserved |
| BILL-012 | automated test (real Stripe SDK HMAC) | Signed `customer.subscription.updated` (`status: "past_due"`) → next `POST /v1/usage` returns `402 payment_required`, counters unchanged |

## Usage reporting & period close — USG-001 … USG-008

| Requirement | Level | Check and observed result |
| --- | --- | --- |
| USG-001 | automated test + live | Response includes plan, subscription, period, per-type usage blocks, `totalAmountMicros`, `currency`, `pricingVersion`, `asOf` |
| USG-002 | automated test | Read path performs no writes; rejections alter no reported field |
| USG-003 | design review | Single indexed aggregate SQL statement. **Gap:** no concurrent ingestion-vs-read race test |
| USG-004 | automated test + live job | `close-periods.js` deduplicates multi-event tenants (`3` events → `1` tenant closed), honors `COALESCE(s.plan_code, t.plan_code)`, re-runs idempotently, and under fault injection retries all 3 backoff delays (4 attempts), emits structured alert JSON, and sets `failures = 1` (exit `1` in CLI) |
| USG-005 | unit test | `test/period.test.js` month rollover bounds. **Gap:** no clock-injected HTTP request |
| USG-006 | automated test | `GET /v1/usage?period=2026-01` ignores query param and returns current period |
| USG-007 | automated test + live | `totalAmountMicros` matches SQL sum (`6950` in test; `6750` in live run) |
| USG-008 | verified (`EXPLAIN`) | Single aggregate using `idx_usage_events_tenant_period`; no per-event rows fetched into Node |

## Tenancy — TEN-001 … TEN-008

| Requirement | Level | Check and observed result |
| --- | --- | --- |
| TEN-001 | automated test | `plans` holds `free` (`1,000`/`100,000`/`0`) and `pro` (`50,000`/`5,000,000`/`49,000,000`) |
| TEN-002 | automated test | Cross-tenant isolation passes; missing/bad `X-Tenant-Id` returns `400`/`404` |
| TEN-003 | automated test | `planCode` in `POST /v1/usage` rejected (`422`); plans only written by seed and verified webhook handlers |
| TEN-004 | automated test | Free tenant has no `subscriptions` row and reports `status: "active"`, `currentPeriodEnd: null` |
| TEN-005 | unit + acceptance | Status matrix passes; `past_due` yields `402` |
| TEN-006 | automated test | Deliberate mismatch uses subscription plan across `GET /v1/usage`, `POST /v1/usage`, and `close-periods.js`, logging `plan_mismatch` once per request |
| TEN-007 | automated test + CLI | `seed.js` ×2 keeps 2 plans, 2 tenants |
| TEN-008 | verified | Numbers agree across `plans`, `README.md`, and `GET /v1/usage` |

## Brief Acceptance Probes

| Probe | Level | Result |
| --- | --- | --- |
| **PROBE 1** — same request twice, one key | automated test + live server | **Pass** (sequential, 6-way concurrent, reordered JSON, post-upgrade replay → 1 event, byte-identical body, `Idempotency-Replayed: true`) |
| **PROBE 2** — exact quota boundary | automated test | **Pass** (`999 + 1` → `201`; `1000 + 1` → `429` + `Retry-After`; 6-way concurrent `999/1000` → 1×`201`, 5×`429`; `past_due` → `402`; downgraded cross-quota clean) |
| **PROBE 3** — Stripe test Checkout flips Free → Pro | automated test (mocked Checkout API + real SDK HMAC webhook) | **Pass (automated)** — live Stripe Dashboard/CLI session not run (no Stripe credentials/CLI on this host) |
| **PROBE 4** — forged webhook `400`, replay once | automated test (real Stripe SDK HMAC on raw body) | **Pass (automated)** — forged/missing sig → `400` + 0 rows; replay → `200 duplicate: true` |
| **PROBE 5** — pinned token rules & `/v1/usage` match | automated test + live server | **Pass** (`1200/800/300/200` → `6,750 µ$`, `GET /v1/usage` matches) |

## Not verified

- **Live Stripe CLI (`stripe listen` / `stripe trigger`) & hosted Checkout UI:** Stripe CLI and test-mode account keys are not configured on this machine. All webhook verification uses real Stripe SDK HMAC-SHA256 signatures over raw HTTP bytes; outbound Stripe API calls are mocked in `test/billing.acceptance.test.js`.
- **Docker build & `docker compose up -d db`:** Docker Desktop Linux engine was stopped on this host (`open //./pipe/dockerDesktopLinuxEngine: The system cannot find the file specified`); native PostgreSQL 18.4 verified the schema, seed, server, job, and acceptance suites.
- **`COST-005` runtime rate change:** Read paths never re-price (reviewed), not exercised by mutating rates at runtime.
- **`USG-003` concurrent read/write race:** Single aggregate statement reviewed, no explicit read-vs-write race test.
- **`QTA-005` / `USG-005` clock-injected HTTP rollover:** Covered via unit tests on `src/services/period.js`, not via clock injection on the HTTP layer.

## Secret & hygiene check

- `git grep` across tracked files finds zero live or real test Stripe keys or webhook secrets; `.env`, `.pgdata`, and `server.log` are untracked and git-ignored; `.env.example` holds placeholders only.
- `git grep` finds zero `parseFloat` or `toFixed` calls in `src/` or `scripts/`.
