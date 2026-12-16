# Architecture

**Status:** Target architecture agreed 2026-11-14; all write, read, Stripe billing/webhook, and background job paths implemented and verified 2026-12-16.
**Last updated:** 2026-12-16

## Components

| Component | Responsibility | Path |
| --- | --- | --- |
| HTTP app | Middleware order, route mounting, JSON parsing, error translation | `src/app.js`, `src/server.js` |
| Request context middleware | Request ID, tenant header resolution, structured request log | `src/middleware/` |
| Routes | Path and method wiring only | `src/routes/*.routes.js` |
| Controllers | Parse request, call one service, choose status code | `src/controllers/*.controller.js` |
| Validators | Pure functions returning `{ ok, value }` or `{ ok: false, errors[] }` | `src/validators/` |
| Services | Business decisions: replay, quota, pricing, webhook state transitions | `src/services/` |
| Repositories | SQL and row mapping; no business rules | `src/repositories/` |
| Config | Env parsing, pricing constants, Stripe client | `src/config/` |
| Schema | Ordered SQL migrations | `db/migrations/` |
| Scripts | Migration runner, seed, period-close job, probes | `scripts/` |
| Tests | `node:test` suites with a real test database | `test/` |

Dependency direction is one-way: route → controller → service → repository → database.
A service never imports a controller, a repository never imports a service, and pricing never reads the database.

## Request paths

**Billable write path (`POST /v1/usage`)**

1. Middleware assigns `requestId`, resolves `X-Tenant-Id` to a tenant row, and parses JSON with a raw-body-independent parser.
2. Validator checks header shape, body shape, quantity bounds and token category integers.
3. Metering service computes the deterministic request hash and pricing from the pinned config.
4. Inside one transaction: claim `(tenant_id, idempotency_key)` by inserting the event with `ON CONFLICT DO NOTHING`; if the key exists, compare hashes and return the stored response; otherwise reserve quota with a conditional counter update; if the reservation fails, roll back and return `402`/`429`; otherwise persist the response snapshot and commit.
5. Controller returns the stored/first status and body, with `Idempotency-Replayed: true` on replay.

**Read path (`GET /v1/usage`)**

Tenant middleware → usage service → one repository query joining the tenant's plan, subscription and current-period counters plus `SUM(amount_micros)` over the period's events → response. No writes, no side effects.

**Payment sync path (`POST /webhooks/stripe`)**

Raw body parser (mounted before `express.json()` for this path) → signature verification → insert `stripe_events` row with `ON CONFLICT DO NOTHING` → if already processed, return `200` duplicate; if new or previously failed, dispatch the event type to a handler → handler upserts the subscription mirror and tenant plan in one transaction → mark event processed → `200`. Signature failure or unparseable payload returns `400` before any write. Handler exceptions return `500` with the event left unprocessed so Stripe retries.

**Background path (`npm run job:close-periods`)**

Loads tenants with usage in the last closed period, upserts an immutable snapshot per tenant, retries each with exponential backoff, emits a structured alert line on final failure, and exits non-zero if any tenant failed.

## Shared boundaries

- **Tenancy** is established once in middleware and passed as a domain object; no service re-reads the header.
- **Money** enters and leaves the system only as integer micro-dollars. Formatting to dollars happens in the read model or in tests, never inside arithmetic.
- **Pricing** is a pure function of `(usage quantities, pricing_version)`; it performs no I/O and is the only place rates are interpreted.
- **Idempotency** is owned by the metering transaction; quota and billing must not implement their own dedupe for usage.
- **Stripe state** is owned by the billing service; nothing else writes `subscriptions` or `tenants.plan_code`.
- **Period** calculation is a single shared helper used by metering, quota, reporting and the close job, so the boundary cannot drift between features.

## Scaffold gaps to fix before feature work

These were prerequisites for the first phase; all are resolved as of 2026-12-16.

| Gap | Observation | Status 2026-12-16 |
| --- | --- | --- |
| Docker start command | Entrypoint must be `src/server.js` | Resolved: `Dockerfile` runs `node src/server.js` with `npm ci --omit=dev`; Docker Desktop engine stopped on this host (build not executed) |
| No test script | `npm test` must exist | Resolved: `node --test --test-concurrency=1 test/*.test.js` (`69/69` with DB, `34/35` unit-only) |
| No schema tooling | Ordered migrations must apply idempotently | Resolved: `npm run migrate` applies pending files and verifies LF-normalized checksums |
| No seed | Demo tenants and plans | Resolved: idempotent `npm run seed` |
| Env template | Placeholders only | Resolved: `.env.example` has database, Stripe and app-origin placeholders; `.env` ignored |
| No pricing module | One pinned module | Resolved: `src/config/pricing.js` with exported `toSafeInteger` |
| Layering in middleware/routes | Tenant SQL & usage handlers | Resolved: extracted `src/repositories/tenant.repository.js` and `src/controllers/usage.controller.js`; health check unchanged by design |
| Stripe dependency & routes | SDK, client guard, Checkout, raw-body webhook | Resolved: `src/config/stripe.js` (`BILL-008` guard), `POST /v1/billing/checkout`, `POST /webhooks/stripe` before `express.json()`, verified in `test/billing.acceptance.test.js` |

`README.md` was reconciled with the implemented behavior.

## Deployment and runtime

Local and container runtime use PostgreSQL 16 through `docker compose`; the app connects with `DATABASE_URL`.
The service is a single stateless Node process; no in-memory state may be required for correctness, because retries and restarts occur.
The Stripe CLI forwards webhooks to `localhost`; no public tunnel is part of the design.
Production hosting is out of scope for the capstone; the container must still boot with an injected `DATABASE_URL`.

## Technical recommendations for later review

These are not requirements:

- Add an idempotency-key retention policy and a cleanup job once key volume is understood.
- Replace the trusted tenant header with API-key authentication when this leaves the capstone context.
- Add a read-replica or materialized rollup if `GET /v1/usage` becomes hot; the current SUM over one month is sufficient.
- Consider an outbox if customer-facing usage events are ever emitted.
