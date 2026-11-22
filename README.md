# FlyRank Usage Metering & Billing Engine

A small Node.js/Express/PostgreSQL service that records billable usage exactly once, enforces monthly quotas in the same transaction, prices usage in integer micro-dollars, and reports the current period.

The authoritative behavior is specified in [`specs/`](specs/README.md); [`AGENTS.md`](AGENTS.md) routes contributors through it.

## Status

| Area | State |
| --- | --- |
| Metering (`POST /v1/usage`), idempotency, quota, pricing | Implemented and covered by acceptance tests |
| Usage reporting (`GET /v1/usage`) and the period-close job | Implemented and covered |
| Schema, migrations, seed, configuration | Implemented |
| Stripe checkout and webhooks | **Not implemented** — spec agreed in [`specs/features/stripe-billing`](specs/features/stripe-billing/spec.md), no code yet |
| Authentication, invoices, proration, overage, historical API, dashboard | Deliberately out of scope |

Evidence for every implemented requirement, including what was not run, is in [`EVIDENCE.md`](EVIDENCE.md).

## Plans

| Plan | API calls / month | Tokens / month | Monthly price | Purchasable |
| --- | --- | --- | --- | --- |
| Free | 1,000 | 100,000 | $0 | no |
| Pro | 50,000 | 5,000,000 | $49.00 | yes (needs Stripe configuration) |

Pricing rates (`2026-11-v1`): API calls 200,000 µ$ per 1,000; input 1,250,000 µ$/1M; cached input 312,500 µ$/1M; output and reasoning 10,000,000 µ$/1M. All money is integer micro-dollars (`1 USD = 1,000,000 µ$`) computed with `BigInt`.

## Architecture

```
client ──▶ Express app (src/app.js)
             │  request-id → tenant middleware → JSON parser
             ├── GET  /health ─────────────▶ health controller ──▶ pg pool
             ├── POST /v1/usage ───────────▶ validator ──▶ metering service
             │                                            │  ONE transaction:
             │                                            │  claim event → entitlement
             │                                            │  → reserve quota
             │                                            │  → store response
             │                                            └▶ usage.repository (SQL)
             ├── GET  /v1/usage ───────────▶ reporting service ──▶ one aggregate query
             └── errors ───────────────────▶ error envelope

scripts/run-migration.js ──▶ db/migrations/*.sql (recorded in schema_migrations)
scripts/seed.js          ──▶ plans + two demo tenants (idempotent)
scripts/jobs/close-periods.js ──▶ usage_period_snapshots (retries, alerts, non-zero exit)
```

Routes contain no SQL, services never touch `req`/`res`, repositories make no business decisions.

## Setup

Requires Node.js 20+ and PostgreSQL 16+ (18 is also fine).

```bash
docker compose up -d db        # PostgreSQL on host port 5433
cp .env.example .env           # replace the Stripe placeholders if you use billing
npm install
npm run migrate                # applies db/migrations in order; safe to re-run
npm run seed                   # two plans, two demo tenants; safe to re-run
npm test
npm start                      # http://localhost:3000/health
```

Without Docker, point `DATABASE_URL` at any PostgreSQL instance and run the same `migrate`, `seed` and `start` commands.

`npm test` runs unit suites always. The acceptance suite runs when `TEST_DATABASE_URL` is set and uses that database only:

```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/usage_billing_test npm test
```

## API

All `/v1` requests need `X-Tenant-Id`. Seeded demo tenants:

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

The first request returns `201` with the event id, canonical quantity, `amountMicros`, `pricingVersion`, period bounds and quota standing for both types. A repeat with the same key and payload returns the stored body byte-for-byte plus `Idempotency-Replayed: true`. The same key with a different payload returns `409 idempotency_key_reuse`.

### `GET /v1/usage`

Returns plan, effective subscription status, current UTC month bounds, per-type used/limit/remaining/amount and `totalAmountMicros`. Read-only, current period only; query parameters are ignored.

## Quota and status codes

- The boundary is inclusive: a request is allowed when `used + requested <= limit`. With 1,000 API calls used, the next call is rejected.
- `429 quota_exceeded` — an active plan's allowance is exhausted. Includes `details` (`quotaType`, `used`, `limit`, `requested`, `remaining`, `resetsAt`) and `Retry-After`.
- `402 payment_required` — the subscription is not entitlement-bearing (`past_due`, `unpaid`, `canceled`, `paused`, …); checked before quota math.
- `400` `tenant_required` / `invalid_idempotency_key` / `malformed_json`, `404 unknown_tenant`, `409 idempotency_key_reuse`, `422 validation_failed`.
- A rejected request writes no event, consumes no key and changes no counter.

## Limitations

- **No authentication.** Tenancy is a trusted `X-Tenant-Id` header; this is a capstone boundary, not a security model.
- **Stripe billing is not implemented.** There is no Checkout endpoint, webhook route, signature verification or plan sync. The `pro` demo tenant uses synthetic Stripe IDs.
- **No historical usage API**; only the current UTC month is readable. Closed periods are stored in `usage_period_snapshots` but not exposed.
- **No invoices, proration, overage billing, alerts (other than job failure lines) or dashboard.**
- Idempotency keys and stored responses are retained indefinitely (open question Q2).
- The plan-close job retries and exits non-zero on failure, but the failure path was not fault-injected during verification.
- Concurrent read consistency (`USG-003`) and rate-change immutability (`COST-005`) are by design (single aggregate, amounts never recomputed) but were not separately exercised.
