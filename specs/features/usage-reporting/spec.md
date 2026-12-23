# Usage reporting

**Document status:** Agreed from the capstone brief 2026-11-14; implementation reconciled 2026-11-22; period-close fixes and fault-injection test verified 2026-12-16.
**Delivery status:** Done.
**Last updated:** 2026-12-23
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Answer "what have I used, what is left, and what does it cost so far" for the current UTC month, from committed data only, with numbers that match the pricing rules exactly.
It also owns the background job that closes a finished period into a snapshot with retries and failure alerts.

This feature owns `GET /v1/usage`, the read model and `scripts/jobs/close-periods.js`.
It does not own counters, event amounts or plan state.

## Current implemented behavior

Implemented in `src/services/usage-reporting.js` (one aggregate query) and `scripts/jobs/close-periods.js` (snapshot upsert with retries, alert lines and non-zero exit).

## Implemented behavior

- **USG-001 — Current-period summary.** Returns plan, effective subscription status, current period bounds, per-type used/limit/remaining/amount and a total for the current UTC month.
- **USG-002 — Committed data only.** The read path is read-only and reflects committed events and counters.
- **USG-003 — Consistency.** Counters and monetary totals come from one aggregate statement.
- **USG-004 — Period close.** For every tenant with activity in the last closed period, one snapshot row is upserted with plan, counters, per-type amounts, total and observed pricing versions. It retries each tenant (250 ms / 1 s / 4 s, with jitter), logs a structured alert on final failure and exits non-zero if any tenant failed.
- **USG-005 — Rollover.** Reads use the shared period helper, so a new month reports zero usage with new bounds.
- **USG-006 — No history API.** Query parameters are ignored; only the current period is returned.
- **USG-007 — Matching totals.** `totalAmountMicros` equals the sum of both type amounts and the stored event amounts; `remaining = max(limit - used, 0)`.
- **USG-008 — Read performance.** The aggregate uses `(tenant_id, period_start)` and never loads individual events.

## Proposals and open questions

- **Q12 — Historical API.** Not exposed; snapshots exist for audit only.
- **Q13 — Projected month-end cost.** Not implemented.
- **Q14 — Snapshot retention.** Retained indefinitely; no pruning policy.
- **Proposal (not agreed) — materialized rollup.** Unnecessary at capstone scale.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| USG-001 | Response contains plan, status, period, both blocks, total, currency, `pricingVersion`, `asOf` | Verified | Reporting test + live transcript |
| USG-002 | Rejected request changes no field; repeated reads identical between writes | Verified | Read path performs no writes; rejection tests |
| USG-003 | Concurrent ingestion cannot mix counter and amount snapshots | Verified | `test/acceptance.test.js` 10-write vs 10-read race confirms every read snapshot preserves `amountMicros === used * 200` |
| USG-004 | Job twice → one snapshot; injected failure exits non-zero and alerts | Verified | Double-run, multi-event dedupe (`DISTINCT`), `TEN-006` plan resolution, and fault-injected 4-attempt / 3-backoff-delay alert test all pass in `test/acceptance.test.js` |
| USG-005 | At `2026-12-01T00:00:00Z` the response reports zero usage and December bounds | Verified | Period unit tests + clock-injected HTTP rollover test in `test/acceptance.test.js` |
| USG-006 | `?period=` is rejected or ignored, not honored | Verified | Returns the current period |
| USG-007 | 200 µ$ call + 6,750 µ$ token event → `totalAmountMicros = 6950` | Verified | Reporting test + SQL sum comparison |
| USG-008 | Query plan uses the composite index; no per-event rows fetched | Verified | `EXPLAIN` shows `Index Scan using idx_usage_events_tenant_period` |

## API and backend approach

Contract: [api.md](../../api.md#get-v1usage). One parameterized query joins tenant, plan, subscription, the period counter and filtered event sums:

```sql
SELECT t.id, COALESCE(s.plan_code, t.plan_code) AS plan_code,
       p.api_calls_limit, p.tokens_limit, s.status, s.cancel_at_period_end, s.current_period_end,
       COALESCE(u.api_calls_used, 0), COALESCE(u.tokens_used, 0),
       COALESCE(SUM(e.amount_micros) FILTER (WHERE e.type = 'api_call'), 0),
       COALESCE(SUM(e.amount_micros) FILTER (WHERE e.type = 'ai_tokens'), 0)
FROM tenants t
LEFT JOIN subscriptions s ON s.tenant_id = t.id
JOIN plans p ON p.code = COALESCE(s.plan_code, t.plan_code)
LEFT JOIN tenant_period_usage u ON u.tenant_id = t.id AND u.period_start = $2
LEFT JOIN usage_events e ON e.tenant_id = t.id AND e.period_start = $2
WHERE t.id = $1
GROUP BY …;
```

Bigint sums are converted with `BigInt(String(value))` and emitted as JSON integers.
`pricingVersion` is the version applied to new events, never a maximum over history.

**Period close job.** `scripts/jobs/close-periods.js` uses `lastClosedPeriod()` from `src/services/period.js`, selects tenants with a counter or event row in that period, aggregates per type, collects distinct pricing versions and upserts `usage_period_snapshots`. Alert line shape: `{ level: "alert", job: "close-periods", tenantId, periodStart, error }`. Exit `0` only when every tenant succeeded.

## Delivery and handoff

| Task | Owner | Status | Verification |
| --- | --- | --- | --- |
| Aggregate read query | Pricing | Done | `EXPLAIN` + totals |
| Response mapper with bigint serialization | Pricing | Done | Integer assertions |
| Route, controller, tenant error mapping | Pricing | Done | 400/404/200 matrix |
| Snapshot migration | Platform | Done | Migration re-run |
| Close-period job with retries and alerts | Platform | Done | Double-run test; failure path not injected |
| Evidence for USG-007 and USG-004 | Verification | Done | `EVIDENCE.md` |

## Decisions and revisions

- 2026-11-14: Current period only, so the read path stays one indexed aggregate.
- 2026-11-14: The close job upserts so a partial run is correctable without deleting data.
- 2026-11-14: Counters are authoritative for `used`; event sums are authoritative for money.
- 2026-11-22: The read model resolves the plan from the subscription mirror when present, matching TEN-006.
- 2026-12-16: Fixed all three `scripts/jobs/close-periods.js` defects (`SELECT DISTINCT`, `COALESCE(s.plan_code, t.plan_code)`, `ATTEMPTS = 4` for 3 backoff retries `[250, 1000, 4000]`), added multi-event + fault-injected alert test, and switched `src/services/usage-reporting.js` total addition to `BigInt` + `toSafeInteger`.
