# Quota enforcement

**Document status:** Agreed from the capstone brief 2026-11-14.
**Delivery status:** Not started.
**Last updated:** 2026-11-14
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Decide, before any billable work is recorded, whether the tenant may proceed, and explain a refusal in a way a machine can act on and a human can understand.
The boundary must be exact: the request that reaches the limit is allowed, and the next one is rejected with the right status code.

This feature owns the period counter, the boundary rule, and the `402`/`429` responses.
It does not own the event record (metering), pricing, or subscription state (billing).

## Current implemented behavior

Not implemented. No counter table, limit check, or non-2xx business response exists.

## Agreed pending behavior

- **QTA-001 — Pre-flight check.** A billable request shall be checked against the tenant's current plan limits before its usage event is committed, inside the same transaction as the event and counter update.
- **QTA-002 — Inclusive boundary.** The request shall be allowed if and only if `used + requested <= limit`. At 999 of 1,000 API calls, one call is allowed; at 1,000 of 1,000, the next call is rejected. A request larger than the remaining allowance is rejected in full; partial consumption is not performed.
- **QTA-003 — Quota rejection.** When an entitled tenant's allowance is exhausted, the response shall be `429 quota_exceeded`, include the blocking quota in `details` (`quotaType`, `used`, `limit`, `requested`, `remaining`, `resetsAt`), and set `Retry-After` to whole seconds until `period_end`. No event or counter change shall occur.
- **QTA-004 — Payment rejection.** When a tenant's subscription is not entitlement-bearing, the response shall be `402 payment_required` before quota arithmetic is evaluated. The message shall direct the tenant to update payment or upgrade, and shall not claim a usage limit was hit.
- **QTA-005 — Period.** Counters shall be per tenant per UTC calendar month. A request on the first instant of a month uses the new period's counter, which starts at zero; the previous period's counter is immutable thereafter.
- **QTA-006 — Explicable refusal.** Both refusals shall name the quota, the numbers involved, and the reset time. A bare status code or a generic "limit reached" is a defect.
- **QTA-007 — Immediate plan effect.** A plan change (upgrade or downgrade) shall apply to the current period immediately, measured against the existing counter. No proration, credit, or counter reset is performed. A downgrade below current usage leaves the tenant blocked until the next period.
- **QTA-008 — No negative or silent consumption.** Counters shall never go negative, and a rejected request shall not consume any fraction of the allowance.
- **QTA-009 — Token accounting.** For `ai_tokens`, the quota quantity shall be the sum of all four token categories, matching the canonical quantity in [contracts](../../coordination/contracts.md).

## Proposals and open questions

- **Q5 — 402 versus 429 for a free tenant at its limit.** The brief allows either. This spec chooses `429` for an active plan whose allowance is spent, and reserves `402` for a payment/entitlement problem. Consequence: a Free tenant sees `429` and must upgrade from the message's guidance, not from the status code. Revisit if the evaluation expects `402` on the free boundary.
- **Q6 — Soft limit warnings.** Alerts at 80% and 100% are a stretch goal; they need a notification channel that core does not have.
- **Proposal (not agreed) — rate limiting.** Per-minute or per-second throttling is a different mechanism and is not implied by monthly quotas.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| QTA-001 | A rejected request leaves the event count and both counters unchanged | Not started | Not run |
| QTA-002 | With 999 calls used, one more returns `201`; with 1,000 used, the next returns `429` | Not started | Not run; brief PROBE 2 |
| QTA-002 | A token request larger than the remaining token allowance is rejected entirely | Not started | Not run |
| QTA-003 | The `429` body identifies `quotaType`, used, limit, requested, `resetsAt`; `Retry-After` is present and positive | Not started | Not run |
| QTA-004 | A `past_due` subscription yields `402`, not `429`, even with allowance remaining | Not started | Not run |
| QTA-005 | A request at `2026-12-01T00:00:00Z` uses a fresh zeroed counter | Not started | Not run |
| QTA-006 | Both messages state the quota name, numbers and reset time | Not started | Not run |
| QTA-007 | Upgrading from Free at 1,000/1,000 lets the next call through without a reset | Not started | Not run |
| QTA-008 | Counters remain non-negative after a rejected oversized request | Not started | Not run |
| QTA-009 | A 2,500-token event consumes exactly 2,500 of 100,000 | Not started | Not run |

## API and backend approach

Response shapes and codes are in [api.md](../../api.md#post-v1usage) and [contracts](../../coordination/contracts.md). This section records the enforcement mechanics.

Order inside the metering transaction, after the idempotency claim:

1. Read the tenant's plan limits and subscription entitlement (already resolved by middleware; re-read the limit inside the transaction so a concurrent upgrade is visible).
2. If not entitled → roll back, return `402` with `details.quotaType = "subscription"`.
3. Attempt the conditional counter reservation. The `WHERE` clause carries the limit; a returned row proves the request fits.
4. No row returned → roll back, determine which quota would be exceeded (calls or tokens) from the requested quantity and the counter read for the response, and return `429`.

Why a conditional update rather than `SELECT` then check: two concurrent requests at 999/1,000 must not both succeed. The row-level lock taken by `UPDATE` plus the `WHERE` predicate makes the second wait and then fail its predicate, exactly once.

Counter upsert shape (one statement per usage type, inside the transaction):

```sql
INSERT INTO tenant_period_usage (tenant_id, period_start, api_calls_used, tokens_used)
VALUES ($tenant, $period, $calls, 0)
ON CONFLICT (tenant_id, period_start) DO UPDATE
SET api_calls_used = tenant_period_usage.api_calls_used + EXCLUDED.api_calls_used,
    updated_at = now()
WHERE tenant_period_usage.api_calls_used + EXCLUDED.api_calls_used <= $api_limit
RETURNING api_calls_used;
```

`$api_limit` comes from the plan read in step 1. The token variant is identical against `tokens_used`.

`Retry-After` is `ceil((period_end - now) / 1000)` in seconds, floored at 1.
`resetsAt` is the ISO timestamp of `period_end`.

The message is assembled by one formatter so both codes read consistently:

- `429`: `Monthly API call quota exceeded: 1000 of 1000 used, 1 requested. Resets 2026-12-01T00:00:00.000Z.`
- `402`: `Subscription is past_due. Update payment to continue using metered features.`

Do not include the tenant's email, Stripe IDs or internal plan IDs in either message.

Period helper: `src/services/period.js` (or equivalent) exports `periodFor(instant)` returning `{ start: "YYYY-MM-01", end: "YYYY-MM-01", resetsAt }`. It is the only implementation of month boundaries; reporting and the close job import it.

## Delivery and handoff

| Task | Owner | Status | Verification / dependency |
| --- | --- | --- | --- |
| Shared period helper | Platform | Pending | Unit tests around month edges and a leap year |
| Entitlement helper over subscription status | Platform | Pending | Status matrix test |
| Conditional reservation SQL | Metering | Pending | Concurrent boundary test at 999/1,000 |
| 402/429 formatter and controller mapping | Metering | Pending | Assert exact fields and messages |
| Plan-change behavior verification | Metering | Pending | Depends on webhook plan sync |
| Evidence for QTA-002 | Verification | Pending | Paste boundary transcript into `EVIDENCE.md` |

Handoff note: billing must not update counters when a plan changes; only `tenants.plan_code` and the subscription mirror change, and the next request measures the existing counter against the new limit.

## Decisions and revisions

- 2026-11-14: Inclusive boundary adopted and published in the README, because the brief's probe explicitly asks what happens at the exact limit.
- 2026-11-14: `429` for exhausted allowance, `402` only for entitlement, with the rationale recorded in [ADR-0004](../../decisions/0004-quota-boundary-and-status-codes.md).
- 2026-11-14: Oversized requests are rejected rather than partially fulfilled; partial usage would make the response ambiguous and the cost non-obvious.
- 2026-11-14: Plan changes affect the current period with no proration, matching the stated non-goal.
