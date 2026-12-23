# Quota enforcement

**Document status:** Agreed from the capstone brief 2026-11-14; implementation reconciled 2026-11-22; cross-quota downgrade fix verified 2026-12-16.
**Delivery status:** Done.
**Last updated:** 2026-12-23
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Decide, before any billable work is recorded, whether the tenant may proceed, and explain a refusal in a way a machine can act on and a human can understand.
The boundary is exact: the request that reaches the limit is allowed, and the next one is rejected with the right status code.

This feature owns the period counter, the boundary rule and the `402`/`429` responses.
It does not own the event record, pricing or subscription state.

## Current implemented behavior

Implemented. `tenant_period_usage` is reserved by one conditional statement inside the metering transaction; `src/services/period.js` is the only month-boundary implementation; `src/services/entitlement.js` maps subscription status to entitlement.

## Implemented behavior

- **QTA-001 — Pre-flight check.** The request is checked against the plan limits before its event commits, inside the same transaction.
- **QTA-002 — Inclusive boundary.** Allowed iff `used + requested <= limit`. Oversized requests are rejected in full; no partial consumption.
- **QTA-003 — Quota rejection.** `429 quota_exceeded` with `details` (`quotaType`, `used`, `limit`, `requested`, `remaining`, `resetsAt`) and `Retry-After` in whole seconds.
- **QTA-004 — Payment rejection.** `402 payment_required` before quota arithmetic when the subscription is not entitlement-bearing.
- **QTA-005 — Period.** Counters are per tenant per UTC calendar month, keyed `(tenant_id, period_start)`; the previous period's row is untouched.
- **QTA-006 — Explicable refusal.** Both messages name the quota, numbers and reset/status guidance.
- **QTA-007 — Immediate plan effect.** A plan change applies to the existing counter with no reset or proration.
- **QTA-008 — No negative or silent consumption.** Rejected requests change nothing; schema checks forbid negative counters.
- **QTA-009 — Token accounting.** `ai_tokens` consumes the sum of all four categories.

## Proposals and open questions

- **Q5 — Free tenant at its limit** returns `429` (active plan allowance), reserving `402` for payment problems.
- **Q6 — Soft limit warnings** remain a stretch goal with no notification channel.
- **Proposal (not agreed) — rate limiting.** Out of scope.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| QTA-001 | Rejected request leaves event count and counters unchanged | Verified | Rejection tests assert 0 new events and unchanged counters |
| QTA-002 | 999 used → allowed; 1,000 used → `429` | Verified | Boundary test in `test/acceptance.test.js` + 2026-12-16 6-way concurrent race (1×`201`, 5×`429`, counter `1000`) |
| QTA-002 | Oversized token request rejected entirely | Verified | 99,000 + 2,500 → `429`, counter unchanged |
| QTA-003 | `429` identifies quota and numbers; `Retry-After` positive | Verified | Boundary + downgraded cross-quota regression tests assert every detail field and `Retry-After` |
| QTA-004 | `past_due` yields `402`, not `429` | Verified | Past-due test + Stripe webhook `past_due` test |
| QTA-005 | First instant of a month uses a fresh zeroed counter | Verified | Period unit tests + clock-injected HTTP rollover test in `test/acceptance.test.js` (`2026-11-30T23:59:59Z` → `2026-12-01T00:00:00Z`, November row untouched at `1,000`) |
| QTA-006 | Both messages state quota, numbers and reset time | Verified | Boundary, past-due, and downgraded cross-quota assertions |
| QTA-007 | Upgrade at 1,000/1,000 lets the next call through without reset | Verified | Upgrade test (`MET-007/QTA-007`) + downgrade cross-quota regression test |
| QTA-008 | Counters non-negative after a rejected oversized request | Verified | Counter assertion after rejection; schema `CHECK >= 0` |
| QTA-009 | 2,500-token event consumes exactly 2,500 of 100,000 | Verified | Token example test |

## API and backend approach

Response shapes and codes: [api.md](../../api.md#post-v1usage) and [contracts](../../coordination/contracts.md).

Reservation statement (`src/repositories/usage.repository.js`):

```sql
INSERT INTO tenant_period_usage (tenant_id, period_start, api_calls_used, tokens_used)
SELECT $1, $2::date, $3::bigint, $4::bigint
WHERE ($3::bigint = 0 OR $3::bigint <= $5::bigint)
  AND ($4::bigint = 0 OR $4::bigint <= $6::bigint)
ON CONFLICT (tenant_id, period_start) DO UPDATE
SET api_calls_used = tenant_period_usage.api_calls_used + EXCLUDED.api_calls_used,
    tokens_used = tenant_period_usage.tokens_used + EXCLUDED.tokens_used,
    updated_at = now()
WHERE (EXCLUDED.api_calls_used = 0 OR tenant_period_usage.api_calls_used + EXCLUDED.api_calls_used <= $5::bigint)
  AND (EXCLUDED.tokens_used = 0 OR tenant_period_usage.tokens_used + EXCLUDED.tokens_used <= $6::bigint)
RETURNING api_calls_used, tokens_used;
```

Returned row = allowed. No row = rejection; the service reads the counter to explain which quota blocked the request.
`Retry-After` is `ceil((period_end - now) / 1000)`, floored at 1.

## Delivery and handoff

| Task | Owner | Status | Verification |
| --- | --- | --- | --- |
| Shared period helper | Platform | Done | Month-edge unit tests |
| Entitlement helper over subscription status | Platform | Done | Status matrix unit test |
| Conditional reservation SQL | Metering | Done | Boundary and oversize tests |
| 402/429 formatter and controller mapping | Metering | Done | Field-level assertions |
| Plan-change behavior verification | Metering | Done | Upgrade test |
| Evidence for QTA-002 | Verification | Done | `EVIDENCE.md` |

## Decisions and revisions

- 2026-11-14: Inclusive boundary adopted and published.
- 2026-11-14: `429` for exhausted allowance, `402` only for entitlement (ADR-0004).
- 2026-11-14: Oversized requests are rejected rather than partially fulfilled.
- 2026-11-14: Plan changes affect the current period with no proration.
- 2026-11-22: The new-row branch of the reservation also carries the limit predicate, so a downgraded tenant cannot over-consume by creating the first counter row.
- 2026-12-16: Fixed the cross-quota downgrade bug in `reserveQuota` (guarding each predicate with `delta = 0 OR ...`) and `quotaRejection` (selecting `quotaType` from the requested dimension), and added regression tests covering both downgrade directions and a 6-way concurrent 999/1,000 race.
