# Tenancy and plans

**Document status:** Agreed from the capstone brief 2026-11-14.
**Delivery status:** Not started.
**Last updated:** 2026-11-14
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Every usage event, limit and payment relationship belongs to exactly one tenant, and one plan defines that tenant's monthly allowance.
This feature owns the tenant record, the closed plan catalogue, the local mirror of Stripe subscription state, and the seed that makes the system demonstrable.

It does not own usage ingestion, quota decisions, cost math, or webhook verification; those consume this feature's rows.
Customer self-registration, login, and tenant administration are out of scope (see the constitution).

## Current implemented behavior

Not implemented. `src/config/database.js` exposes a `pg` pool and `GET /health` verifies connectivity; there are no tables, no seed, and no tenant concept in code.

| Observation | Evidence | Limit |
| --- | --- | --- |
| Database connectivity is checked by the health endpoint | `src/controllers/health.controller.js` | No schema exists |
| Environment supplies `DATABASE_URL` only | `src/config/env.js` | No Stripe or billing configuration |

## Agreed pending behavior

- **TEN-001 — Plan catalogue.** The system shall expose exactly two plans with the limits published in [overview](../../overview.md): `free` at 1,000 calls / 100,000 tokens / $0, and `pro` at 50,000 calls / 5,000,000 tokens / $49.00 per month. Values live in the `plans` table and are mirrored in `README.md`.
- **TEN-002 — Tenant ownership.** Every tenant-owned row (event, counter, subscription, snapshot) shall reference exactly one tenant, and every query shall filter by the tenant resolved from the validated request header. No endpoint may read or write another tenant's row.
- **TEN-003 — Plan change authority.** `tenants.plan_code` shall be written only by the idempotent seed and by verified Stripe webhook handlers. No request body, query parameter or header may set a plan directly.
- **TEN-004 — Subscription mirror.** A tenant with no Stripe relationship shall have no `subscriptions` row, `plan_code = 'free'`, and effective status `active`. A tenant with a subscription shall have exactly one row mirroring Stripe's customer, subscription, plan, status and period dates.
- **TEN-005 — Inactive statuses.** The subscription status vocabulary shall be `active`, `trialing`, `past_due`, `unpaid`, `canceled`, `incomplete`, `incomplete_expired`, `paused`. `active` and `trialing` are entitlement-bearing; all others are not, and entitlement is what drives `402` in quota enforcement.
- **TEN-006 — Plan resolution.** The current plan for a tenant shall be `tenants.plan_code`; if a subscription row exists but its `plan_code` disagrees, the subscription row wins and the mismatch is logged as an alert rather than silently resolved.
- **TEN-007 — Idempotent seed.** `npm run seed` shall be safe to run repeatedly. It shall upsert both plans and create two demo tenants with fixed UUIDs, one `free` and one `pro` with an `active` subscription. It shall never duplicate rows or overwrite usage.
- **TEN-008 — Documented numbers.** The two plan figures and the Pro price shall match in `plans`, `README.md`, and the `GET /v1/usage` response. A mismatch is a defect.

## Proposals and open questions

- **Q1 — Authentication.** Core trusts `X-Tenant-Id`. Proposals for API keys per tenant are deferred; adopting them adds a credential table, hashing, rotation and a new failure mode (`401`), and would require a new feature spec.
- **Q2 — Tenant lifecycle.** Whether tenants can be suspended, renamed or deleted, and what happens to their usage history, is undecided. Core has no delete path.
- **Q3 — Plan catalogue growth.** Adding a third plan is a data change plus a Stripe price, but the API's `planCode` enum and the overview table currently assume two; decide before adding.
- **Proposal (not agreed) — per-tenant overrides.** Custom limits per tenant would break `TEN-001` as written and need a precedence rule. Not implemented.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| TEN-001 | `SELECT * FROM plans` returns exactly `free` and `pro` with the published limits and prices | Not started | Not run |
| TEN-002 | A request for tenant A cannot read or mutate tenant B's events, counters or subscription | Not started | Not run |
| TEN-003 | Changing `planCode` in a request body or header does not change the stored plan | Not started | Not run |
| TEN-004 | A free tenant has no subscription row and reports effective status `active` | Not started | Not run |
| TEN-005 | A subscription with `status = 'past_due'` yields `402` on the next billable request | Not started | Not run |
| TEN-006 | A deliberate plan mismatch is logged and the subscription plan is used | Not started | Not run |
| TEN-007 | Running the seed twice leaves two plans and two tenants, with unchanged usage counters | Not started | Not run |
| TEN-008 | The numbers in `plans`, `README.md` and `GET /v1/usage` agree | Not started | Not run |

## API and backend approach

No tenancy-specific endpoint exists; tenancy is a request context plus data.
The `plans` and `tenants` schema is defined in [data/model](../../data/model.md); the seed is a script owned by the platform agent.

Request context middleware resolves `X-Tenant-Id` once, loads the tenant and its plan, and attaches `{ tenantId, plan, subscriptionStatus }`.
A missing header is `400 tenant_required`; an unknown or malformed UUID is `404 unknown_tenant`, deliberately indistinguishable from a nonexistent tenant.
The middleware must not accept a tenant from a body field, query string, or JWT claim.

Seed identifiers:

| Tenant | Fixed UUID | Plan | Subscription |
| --- | --- | --- | --- |
| Demo Free Co | `11111111-1111-4111-8111-111111111111` | `free` | none |
| Demo Pro Co | `22222222-2222-4222-8222-222222222222` | `pro` | `active`, seeded Stripe IDs |

Seeded Stripe identifiers must be clearly synthetic (`cus_seed_demo_pro`, `sub_seed_demo_pro`) so they never collide with real test-mode objects. They are replaced by real test-mode IDs on the first successful Checkout; the handler treats the seeded row as an upsert target, not as an error.

## Delivery and handoff

| Task | Owner | Status | Verification / dependency |
| --- | --- | --- | --- |
| `plans`, `tenants`, `subscriptions` migrations | Platform | Pending | `npm run migrate` twice is a no-op |
| Tenant context middleware and error mapping | Platform | Pending | Header matrix: missing, malformed, unknown, valid |
| Plan and demo tenant seed | Platform | Pending | TEN-007 run-twice check |
| Status vocabulary and entitlement helper | Platform | Pending | Unit test of `isEntitled(status)` |
| Consume context in metering, quota, reporting, billing | Metering, Pricing, Billing | Pending | Depends on middleware landing |

Handoff note: metering must receive the resolved tenant object, never the raw header, so tenant resolution has exactly one implementation.

## Decisions and revisions

- 2026-11-14: Plan numbers pinned (Free 1,000 calls / 100k tokens; Pro 50,000 / 5M at $49) because the brief leaves Pro's numbers open and parallel implementation needs one source.
- 2026-11-14: Entitlement is derived from subscription status rather than a separate `is_active` flag, avoiding a second source of truth for `402`.
- 2026-11-14: Seeded Stripe IDs are synthetic and documented so demo data cannot be mistaken for a real test-mode subscription.
