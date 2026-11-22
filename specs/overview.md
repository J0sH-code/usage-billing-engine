# System overview

**Status:** Scope agreed from the capstone brief 2026-11-14; no behavior implemented beyond `GET /health`.
**Last updated:** 2026-11-14

## Purpose

A multi-tenant metering and billing backend for a SaaS product.
It answers, for one tenant at a time: how much has this customer used this month, what does that cost, and may they do more?

The service is judged on correctness under adverse conditions — the same request retried, a webhook delivered twice, a customer exactly at the limit — not on breadth.

## Actors and journey

| Actor | Interacts through | Needs |
| --- | --- | --- |
| Customer application (server-side) | `POST /v1/usage` with a tenant header and an idempotency key | A definitive allow/reject decision and a durable usage record |
| Customer dashboard or support tool | `GET /v1/usage` | Current usage, limits, remaining allowance, cost to date |
| Tenant administrator | `POST /v1/billing/checkout` then Stripe Checkout (test mode) | Upgrade from Free to Pro without a bespoke payment UI |
| Stripe | `POST /webhooks/stripe` with `Stripe-Signature` | Signature verification, deduplication, fast `2xx` |
| Operator/agent | `npm run migrate`, `npm run seed`, job scripts, `npm test` | Reproducible setup and provable behavior |

The primary journey:

1. A tenant exists on the `free` plan with a monthly period counter.
2. The customer application performs a billable action and calls `POST /v1/usage` with an `Idempotency-Key`.
3. The service replays the stored response if that key was already used, otherwise checks quota, records one event, prices it, and returns the decision with current usage.
4. The customer reads `GET /v1/usage` to see consumed allowance and accrued cost.
5. When the customer needs more, the backend creates a Stripe Checkout session; Stripe's verified webhook moves the tenant to `pro`.
6. At the next UTC month boundary, counters for the new period start at zero; the previous period is closed by a background job into an immutable snapshot.

## Plans and published numbers

Numbers below are the service's documented plan catalogue. They are part of the public contract and must match the seeded rows, `README.md`, and `GET /v1/usage`.

| Plan code | Monthly API calls | Monthly AI tokens | Price | Stripe |
| --- | --- | --- | --- | --- |
| `free` | 1,000 | 100,000 | $0.00 | No subscription |
| `pro` | 50,000 | 5,000,000 | $49.00 / month | Test-mode recurring price |

"AI tokens" counts all token categories reported for an event: fresh input, cached input, output, and reasoning.
A `pro` tenant keeps the same quotas until the subscription is canceled or becomes inactive.

## Scope of this system

| Concern | In scope | Owner spec |
| --- | --- | --- |
| Tenants, plan catalogue, subscription mirror, seeding | Yes | [TEN](features/tenancy-and-plans/spec.md) |
| Idempotent usage ingestion | Yes | [MET](features/metering/spec.md) |
| Pre-flight quota enforcement and honest status codes | Yes | [QTA](features/quota-enforcement/spec.md) |
| Integer cost calculation with token-specific rates | Yes | [COST](features/cost-calculation/spec.md) |
| Stripe Checkout and verified, deduplicated webhooks (test mode) | Yes | [BILL](features/stripe-billing/spec.md) |
| Current-period usage and cost read model | Yes | [USG](features/usage-reporting/spec.md) |
| Period-close background job | Yes (shared requirement) | [USG-004](features/usage-reporting/spec.md) |

## Explicit non-goals

These are out of the core on purpose. Adding one requires a new feature spec and a decision, not an opportunistic commit.

- Authentication, API keys, session management, per-user roles; tenancy is a trusted header in core.
- Real payments, live Stripe mode, invoicing, receipts, tax, refunds, dunning.
- Proration, overage billing, plan changes mid-cycle with credit calculation.
- Historical usage query API, exports, dashboards, charts, any frontend.
- Overage alerts, email notifications, usage webhooks to customers.
- Multi-currency, localization, rounding policy per currency.
- Rate limiting per second; only monthly quotas are enforced.
- Analytics beyond the current period's totals.

## Definition of success

The service succeeds when all of the following are true, each backed by an `EVIDENCE.md` entry:

1. The same billable request sent twice with one key yields exactly one event and an identical second response.
2. Driving a tenant to its exact limit allows the boundary request and rejects the next with `429` (or `402` when the subscription is inactive) plus a message that names the quota and the reset time.
3. A test-mode Checkout flips a tenant from `free` to `pro`, and `GET /v1/usage` immediately reports the new limits.
4. A forged webhook is rejected with `400` and changes nothing; a replayed real event is processed once.
5. The pinned token rules produce exact totals for a published worked example, and `GET /v1/usage` matches.
6. A stranger can clone the repository, run the documented setup, seed, and reproduce the above.

The capstone submission additionally requires `README.md`, `capstone.yaml`, `EVIDENCE.md`, `BUILDLOG.md` and `.env.example`; their content is specified in [delivery/plan.md](delivery/plan.md).

## Verified current state

The repository currently contains an Express scaffold: `src/app.js` mounts `GET /health`, `src/config/database.js` exposes a `pg` pool, and `src/config/env.js` reads `NODE_ENV`, `PORT` and `DATABASE_URL`.
There is no schema, migration runner, test script, seed, Stripe dependency, or business endpoint.
The health endpoint reports `database: "down"` with `503` when PostgreSQL is unreachable and `"not_configured"` when `DATABASE_URL` is absent.
See [architecture](architecture.md) for scaffold gaps that must be fixed before feature work.
