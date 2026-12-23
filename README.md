# FlyRank Usage Metering & Billing Engine

A small Node.js/Express/PostgreSQL service that records billable usage exactly once, enforces monthly quotas in the same transaction, prices usage in integer micro-dollars, mirrors Stripe test-mode subscriptions through signature-verified webhooks, and reports the current period.

The authoritative design and behavior live in [`specs/`](specs/README.md) ([overview](specs/overview.md), [architecture](specs/architecture.md), [API](specs/api.md), [data model](specs/data/model.md), [constitution](specs/constitution.md)); [`AGENTS.md`](AGENTS.md) routes contributors through them.

## Status

| Area | State |
| --- | --- |
| Metering (`POST /v1/usage`), idempotency, quota, pricing | Implemented and verified (`78/78` tests passing) |
| Usage reporting (`GET /v1/usage`) and the period-close job | Implemented and verified (including multi-event dedupe & fault-injected retries/alerts) |
| Stripe billing (`POST /v1/billing/checkout`, `POST /webhooks/stripe`) | Implemented and verified via real Stripe Node SDK (`apiVersion: 2023-10-16`), unit/acceptance fixtures, and live-server probe (`scripts/probes/stripe-billing-probe.js`) |
| Schema, migrations (with checksum drift detection), seed, submission pack | Implemented (`capstone.yaml`, `EVIDENCE.md`, `BUILDLOG.md`, `.env.example`) |
| Authentication, invoices, proration, overage, historical API, dashboard | Deliberately out of scope |

Evidence for every requirement and probe, including what was not exercised live, is in [`EVIDENCE.md`](EVIDENCE.md).

## Plans

| Plan | API calls / month | Tokens / month | Monthly price | Purchasable |
| --- | --- | --- | --- | --- |
| Free | 1,000 | 100,000 | $0 | no |
| Pro | 50,000 | 5,000,000 | $49.00 | yes (Stripe test mode) |

Pricing rates (`2026-11-v1`, pinned in `src/config/pricing.js`): API calls `200,000 µ$` per 1,000; input `1,250,000 µ$`/1M; cached input `312,500 µ$`/1M; output and reasoning `10,000,000 µ$`/1M. All money is integer micro-dollars (`1 USD = 1,000,000 µ$`) computed with `BigInt`.

## Architecture

```
client / Stripe ──▶ Express app (src/app.js)
                      │  request-id
                      ├── GET  /health ──────────────▶ health.controller ──▶ pg pool
                      ├── POST /webhooks/stripe ─────▶ express.raw() (BEFORE express.json)
                      │                                └▶ webhook.controller ──▶ stripe-events.service
                      │                                   │  verify raw signature → dedupe stripe_events
                      │                                   └▶ tx: upsert subscriptions + tenants.plan_code
                      │  express.json()
                      ├── POST /v1/usage ────────────▶ tenant.middleware (tenant.repository)
                      │                                └▶ usage.controller ──▶ validator ──▶ metering.service
                      │                                   │  ONE tx: claim event → entitlement
                      │                                   │  → reserve quota → store idempotency response
                      │                                   └▶ usage.repository (SQL)
                      ├── GET  /v1/usage ────────────▶ usage.controller ──▶ usage-reporting.service (1 aggregate)
                      ├── POST /v1/billing/checkout ─▶ billing.controller ──▶ validator ──▶ billing.service
                      │                                └▶ Stripe test-mode Checkout (no plan write)
                      └── errors ────────────────────▶ error-envelope middleware

scripts/run-migration.js      ──▶ db/migrations/*.sql (schema_migrations + checksum drift guard)
scripts/seed.js               ──▶ plans + two demo tenants (idempotent)
scripts/jobs/close-periods.js ──▶ usage_period_snapshots (3 backoff retries, alerts, non-zero exit)
```

Routes contain no SQL, services never touch `req`/`res`, and repositories make no business decisions.

## Setup

Requires Node.js 20+ and PostgreSQL 16+ (18 is also supported).

```bash
docker compose up -d db        # PostgreSQL on host port 5433
cp .env.example .env           # set Stripe test-mode keys to exercise live Checkout/CLI
npm install
npm run migrate                # applies db/migrations in order; safe to re-run
npm run seed                   # two plans, two demo tenants; safe to re-run
npm test                       # 39 unit checks (no DB required)
npm start                      # http://localhost:3000/health
```

Without Docker, point `DATABASE_URL` at any PostgreSQL instance and run the same `migrate`, `seed`, and `start` commands.

Run the full database-backed acceptance suite (78 tests total — 39 unit + 39 PostgreSQL acceptance — including real Stripe Node SDK fixture transport and raw-body HMAC verification):

```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/usage_billing_test npm test
```

Run the live-server Stripe billing probe (PROBE 3 & PROBE 4 against a running `node src/server.js` + PostgreSQL using a loopback OpenAPI fixture server, or official `stripe/stripe-mock` when `STRIPE_API_HOST`/`STRIPE_API_PORT` are set):

```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/usage_billing_test node scripts/probes/stripe-billing-probe.js
```

Run the period-close background job and local Stripe CLI webhook forwarding:

```bash
npm run job:close-periods
stripe listen --forward-to localhost:3000/webhooks/stripe
```

## API

All `/v1/*` requests require `X-Tenant-Id`. Seeded demo tenants:

| Tenant | `X-Tenant-Id` |
| --- | --- |
| Demo Free Co | `11111111-1111-4111-8111-111111111111` |
| Demo Pro Co | `22222222-2222-4222-8222-222222222222` |

### `POST /v1/usage`

Requires `Idempotency-Key: <8–255 printable ASCII>` and `Content-Type: application/json`.

```json
{ "type": "api_call", "quantity": 1 }
```

```json
{ "type": "ai_tokens", "tokens": { "input": 1200, "cached_input": 800, "output": 300, "reasoning": 200 } }
```

Returns `201` on first use with `usageEventId`, canonical `quantity`, `amountMicros`, `pricingVersion`, period bounds, and quota standing. A repeat with the same key and canonical payload returns the stored body byte-for-byte with `Idempotency-Replayed: true`. Reusing a key with a different payload returns `409 idempotency_key_reuse`.

### `GET /v1/usage`

Returns plan, effective subscription status, current UTC month bounds, per-type used/limit/remaining/amount, and `totalAmountMicros`. Read-only, current period only; query parameters are ignored.

### `POST /v1/billing/checkout`

Creates a Stripe test-mode Checkout session for a purchasable plan (`pro`). Validates redirect URLs (loopback-only outside production → `400 invalid_redirect_url`), refuses non-purchasable plans (`free` → `422`), returns `503 billing_not_configured` if Stripe test keys are absent, and **never** mutates plan or subscription state before a verified webhook arrives.

### `POST /webhooks/stripe`

Mounted before `express.json()` with `express.raw({ type: "application/json" })`. Verifies `Stripe-Signature` on exact raw bytes (`400 invalid_signature` on forgery before any DB write), deduplicates by Stripe event ID in `stripe_events`, handles `checkout.session.completed`, `customer.subscription.updated`, and `customer.subscription.deleted`, returns `200 ignored` for unsupported events or unknown tenants (with a structured alert), and returns `500` leaving the event retryable if a handler throws. Startup refuses any `STRIPE_SECRET_KEY` not prefixed `sk_test_`.

## Quota and status codes

- **Inclusive boundary:** a request is allowed iff `used + requested <= limit`. At 999 of 1,000 API calls used, 1 call succeeds (`201`); at 1,000 used, the next call fails (`429`). Each usage type is checked against its own limit so an earlier downgrade overage in one dimension does not falsely block the other.
- `429 quota_exceeded` — active plan allowance exhausted. Includes `details` (`quotaType`, `used`, `limit`, `requested`, `remaining`, `resetsAt`) and `Retry-After` in whole seconds.
- `402 payment_required` — subscription is not entitlement-bearing (`past_due`, `unpaid`, `canceled`, `paused`, `incomplete`, `incomplete_expired`); evaluated before quota math.
- `400` (`tenant_required`, `invalid_idempotency_key`, `malformed_json`, `invalid_signature`, `invalid_redirect_url`), `404` (`unknown_tenant`, `unknown_plan`, `not_found`), `409` (`idempotency_key_reuse`), `422` (`validation_failed`), `503` (`billing_not_configured`).
- A rejected billable request writes no event, consumes no idempotency key, and changes no counter.

## Limitations

- **No authentication.** Tenancy is resolved from a trusted `X-Tenant-Id` header; adding API keys/auth is a separate future feature.
- **Hosted Stripe Dashboard Checkout UI & `stripe listen` not run from the Philippines.** Stripe does not support account registration in the Philippines. All Checkout and webhook flows — including real `stripe@14.25.0` HTTP calls (`apiVersion: 2023-10-16`) and raw-body HMAC-SHA256 verification — are verified both in `test/billing.acceptance.test.js` and live against `node src/server.js` + PostgreSQL via `scripts/probes/stripe-billing-probe.js` (also compatible with official `stripe/stripe-mock`). Reviewers in Stripe-supported countries can drop test-mode keys into `.env` and run `stripe listen --forward-to localhost:3000/webhooks/stripe` with zero code changes.
- **Out-of-order Stripe webhooks (open question Q9).** Handlers are idempotent upserts, but a stale `customer.subscription.updated` arriving after `customer.subscription.deleted` is not timestamp-fenced in core.
- **No historical usage API**; only the current UTC month is readable. Closed periods are stored in `usage_period_snapshots` for audit.
- **No invoices, proration, overage billing, usage alerts (other than structured job/webhook alerts), or dashboard.**
- Idempotency keys and stored responses are retained indefinitely (open question Q2).
- `docker compose up` and `docker build` were not executed on this machine because the Docker Desktop Linux engine was stopped; native PostgreSQL 18.4 was used for verification.
