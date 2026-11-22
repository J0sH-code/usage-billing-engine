# Tenancy and plans

**Document status:** Agreed from the capstone brief 2026-11-14; implementation reconciled 2026-11-22.
**Delivery status:** Done.
**Last updated:** 2026-11-22
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Every usage event, limit and payment relationship belongs to exactly one tenant, and one plan defines that tenant's monthly allowance.
This feature owns the tenant record, the closed plan catalogue, the local mirror of Stripe subscription state, and the seed.

It does not own usage ingestion, quota decisions, cost math or webhook verification.

## Current implemented behavior

Implemented: migrations, idempotent seed, request-context middleware resolving the tenant and its plan/subscription, and the entitlement helper.

## Implemented behavior

- **TEN-001 — Plan catalogue.** Exactly two plans: `free` (1,000 calls, 100,000 tokens, 0 µ$) and `pro` (50,000 calls, 5,000,000 tokens, 49,000,000 µ$).
- **TEN-002 — Tenant ownership.** Every tenant-owned row references a tenant, and every query filters by the tenant resolved from `X-Tenant-Id`.
- **TEN-003 — Plan change authority.** `tenants.plan_code` is written only by the seed and (future) verified webhook handlers; no request field can set it.
- **TEN-004 — Subscription mirror.** A tenant with no Stripe relationship has no `subscriptions` row, `plan_code = 'free'` and effective status `active`.
- **TEN-005 — Inactive statuses.** `active` and `trialing` are entitlement-bearing; the other six statuses are not and drive `402`.
- **TEN-006 — Plan resolution.** The subscription plan wins a disagreement with `tenants.plan_code`, and the mismatch is logged as a `plan_mismatch` alert line.
- **TEN-007 — Idempotent seed.** `npm run seed` upserts both plans and two fixed-UUID demo tenants without duplicating rows or overwriting usage.
- **TEN-008 — Documented numbers.** Plan figures agree in `plans`, README and `GET /v1/usage`.

## Proposals and open questions

- **Q1 — Authentication.** Core trusts `X-Tenant-Id`; API keys would need a new feature spec.
- **Q2 — Tenant lifecycle.** No suspend/rename/delete path.
- **Q3 — Plan catalogue growth.** A third plan needs an API enum and price decision.
- **Proposal (not agreed) — per-tenant overrides.** Would break TEN-001.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| TEN-001 | `plans` returns exactly `free` and `pro` with published limits/prices | Verified | Seeded `plans` query in `EVIDENCE.md` |
| TEN-002 | Tenant A cannot read or mutate tenant B's data | Verified | Isolation test + header failure matrix |
| TEN-003 | `planCode` in a request does not change the stored plan | Verified | Unknown-field `422` test; plan writes only in seed/billing paths |
| TEN-004 | Free tenant has no subscription row and reports `active` | Verified | Reporting test asserts status and `currentPeriodEnd: null` |
| TEN-005 | `past_due` yields `402` | Verified | Past-due acceptance test + status matrix unit test |
| TEN-006 | A deliberate mismatch is logged and the subscription plan is used | Verified | Mismatch test (Free limits used for a Pro tenant) |
| TEN-007 | Seed twice → two plans, two tenants | Verified | Seed idempotency test |
| TEN-008 | Numbers agree in `plans`, README, `GET /v1/usage` | Verified | Seeded query, README table, reporting test |

## API and backend approach

No tenancy endpoint exists; tenancy is a request context plus data.
`src/middleware/tenant.js` resolves the header once and attaches `{ tenant, plan, subscription }`; a missing header is `400 tenant_required`, and malformed or unknown IDs are `404 unknown_tenant`.

Seed identifiers:

| Tenant | Fixed UUID | Plan | Subscription |
| --- | --- | --- | --- |
| Demo Free Co | `11111111-1111-4111-8111-111111111111` | `free` | none |
| Demo Pro Co | `22222222-2222-4222-8222-222222222222` | `pro` | `active`, synthetic `cus_seed_demo_pro` / `sub_seed_demo_pro` |

## Delivery and handoff

| Task | Owner | Status | Verification |
| --- | --- | --- | --- |
| `plans`, `tenants`, `subscriptions` migrations | Platform | Done | `npm run migrate` twice |
| Tenant context middleware and error mapping | Platform | Done | Header matrix |
| Plan and demo tenant seed | Platform | Done | Run-twice test |
| Status vocabulary and entitlement helper | Platform | Done | Unit test |
| Consume context in metering, quota, reporting | Metering, Pricing | Done | Acceptance suite |

## Decisions and revisions

- 2026-11-14: Plan numbers pinned (Free 1,000/100k; Pro 50,000/5M at $49).
- 2026-11-14: Entitlement derived from subscription status.
- 2026-11-14: Seeded Stripe IDs are synthetic and documented.
- 2026-11-22: Plan resolution moved to `COALESCE(subscription.plan_code, tenant.plan_code)` with an alert log, implementing TEN-006.
