# Constitution

**Status:** Engineering baseline derived from the capstone brief, 2026-11-14.
**Last updated:** 2026-11-14

These rules outrank convenience, speed and test outcomes.
If a task appears to require breaking one, stop and escalate rather than reinterpreting it.

## Purpose

Answer three questions for every tenant, correctly and under retries: how much was used, what does it cost, and is the tenant allowed to do more.
The value of this service is not feature count; it is that the numbers and the limits stay correct when requests are retried, duplicated, reordered, or fail halfway.

## Non-negotiable invariants

1. **Exactly-once metering.** A billable request with one idempotency key produces at most one usage event, and the same key with a different payload is rejected rather than silently replayed.
   Uniqueness is enforced by the database, not by an in-process cache or a pre-check.
2. **Money is integer.** No binary floating point touches a price, amount, total, or rate.
   Amounts are stored and returned as integer micro-dollars; division is explicit, half-up, and performed with `BigInt`.
3. **Quota is checked before the event is recorded**, in the same database transaction that records it.
   There is no "record now, reject later" path.
4. **Payment truth lives at Stripe.** Plan and subscription state changes only through a signature-verified webhook, never through a client-supplied plan field.
5. **Signatures are verified on the raw body.** A forged or unsigned webhook returns `400` and changes nothing.
6. **Secrets are environment-only.** `.env` is git-ignored; `.env.example` carries placeholders; no key, token, header or connection string is logged.
   Stripe live keys are refused at startup.
7. **Tenant isolation is a query condition, not a UI concern.** Every read and write of tenant-owned rows filters by `tenant_id` from the validated request context.
8. **Validation happens at the HTTP boundary.** Bad input returns a clean `400` or `422` with a machine-readable code, never a `500` and never a partial write.
9. **Layering is respected.** Routes and controllers do not contain SQL; services do not read `req`/`res`; repositories do not make business decisions.
10. **An acceptance claim needs evidence.** A requirement is done when a deterministic check or transcript is pasted into `EVIDENCE.md`, and any part that was not exercised is named.

## Deliberate constraints

- **Test mode only.** Stripe test mode, test cards, `sk_test_` keys, `whsec_` signing secret, Stripe CLI forwarding. No live mode, no real money, no invoicing in core.
- **Bounded scope.** Two plans (`free`, `pro`), two usage types (`api_call`, `ai_tokens`), one billable endpoint (`POST /v1/usage`), one read endpoint (`GET /v1/usage`), one webhook endpoint.
- **Small dependency surface.** `express`, `pg`, `dotenv`, `stripe`. No ORM, no validation framework, no scheduler library, no test framework beyond `node:test`.
  SQL is written explicitly; validators are pure functions; jobs are plain scripts runnable by cron or `docker compose run`.
- **No authentication in core.** Tenancy is resolved from a trusted `X-Tenant-Id` header. This is an explicitly recorded limitation, not a security model; adding auth is a separate feature with its own spec.
- **Deterministic tests.** `npm test` runs with `node --test`, needs no network, and mocks the Stripe SDK boundary. A test that requires a live Stripe account is a manual probe, not part of `npm test`.
- **Migrations are the only schema.** No `CREATE TABLE` in application startup code, no manual database edits in evidence. The migration runner is idempotent and records applied files.

## Data constraints

- `plans` are a closed catalogue; tenants reference a plan code.
- Every usage event carries its own `pricing_version`, `amount_micros` and canonical quantity, so a later price change cannot retroactively alter history.
- Period boundaries are UTC calendar months; the period is stored on the event, not derived at read time from `created_at`.
- Counters are per `(tenant_id, period_start)` and are only mutated in the same transaction as the event that justifies them.
- Stripe event IDs are the deduplication key for webhooks; handlers must be idempotent even if a new event ID carries the same state change.

## Working agreements

- Agree behavior and contracts before dependent implementation; drafting and design may iterate freely.
- Prefer the smallest change that satisfies an agreed requirement, and add no endpoint, table, column, or metric without a requirement ID.
- Reconcile the owning spec in the same change as the code; a spec that describes removed behavior is a defect.
- Record dated decisions in the owning spec and, for cross-cutting choices, in `decisions/`.
- Report failures and unverified areas explicitly. A green build is not behavioral proof.

## Not decided here

Authentication and API keys, per-tenant rate limiting beyond monthly quota, historical usage APIs, invoices and proration, overage billing, multi-currency, tax, refunds, production deployment, and Stripe live-mode activation remain open.
They are recorded with their owning feature rather than assumed from this baseline.
