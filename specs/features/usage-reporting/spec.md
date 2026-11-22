# Usage reporting

**Document status:** Agreed from the capstone brief 2026-11-14.
**Delivery status:** Not started.
**Last updated:** 2026-11-14
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Answer "what have I used, what is left, and what does it cost so far" for the current UTC month, from committed data only, with numbers that match the pricing rules exactly.
It also owns the one background job the shared requirements demand: closing a finished period into an immutable snapshot with retries and failure alerts.

This feature owns `GET /v1/usage`, the read model, and `scripts/jobs/close-periods.js`.
It does not own counters (quota), event amounts (pricing), or plan state (tenancy/billing).

## Current implemented behavior

Not implemented. Only `GET /health` exists; there is no aggregate query, response, or job runner.

## Agreed pending behavior

- **USG-001 — Current-period summary.** `GET /v1/usage` shall return the tenant's plan, effective subscription status, current period bounds, per-type used/limit/remaining/amount, and a total amount, for the current UTC month only.
- **USG-002 — Committed data only.** The response shall reflect committed events and counters. It shall never include an in-flight or rejected request, and it shall never mutate state.
- **USG-003 — Consistency.** Counters and monetary totals shall be read in one statement or one transaction so a concurrent ingestion cannot produce `used` from before an event and `amount` from after it.
- **USG-004 — Period close.** A background job shall, for every tenant with activity in the last closed period, write one immutable `usage_period_snapshots` row containing plan, counters, per-type amounts, total and the pricing versions observed. It shall be safe to re-run, retry each tenant with bounded exponential backoff, emit a structured alert line on final failure, and exit non-zero if any tenant failed.
- **USG-005 — Rollover.** On the first instant of a new month, reads shall show zero usage with the new period bounds; the previous period's events remain queryable only through snapshots, not through this API.
- **USG-006 — No history API.** Per-event listing, date-range queries, CSV/JSON export and previous-period retrieval are out of scope. `period` query parameters are not accepted.
- **USG-007 — Matching totals.** `totalAmountMicros` shall equal the sum of the two type amounts and the sum of stored event amounts for the period; `remaining` shall equal `max(limit - used, 0)`.
- **USG-008 — Read performance.** The read path shall use the `(tenant_id, period_start)` index and a single aggregate; it shall not load individual events into the process.

## Proposals and open questions

- **Q12 — Historical API.** Snapshots make history possible, but exposing it needs pagination, authorization, and a decision on whether closed periods are frozen or recomputable. Not agreed.
- **Q13 — Projected month-end cost.** An extrapolation would need a documented method and a "not a bill" label; the brief lists it only as a stretch concept.
- **Q14 — Snapshot retention.** No pruning policy exists; snapshots are small and retained indefinitely.
- **Proposal (not agreed) — materialized rollup.** A per-day rollup table would speed very large tenants; unnecessary at capstone scale.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| USG-001 | Response contains plan, subscription status, period, both usage blocks, total, currency, `pricingVersion`, `asOf` | Not started | Not run |
| USG-002 | A rejected request does not change any field; repeated reads are identical between writes | Not started | Not run |
| USG-003 | Under concurrent ingestion, `used` and `amount` are mutually consistent | Not started | Not run |
| USG-004 | Running the job twice leaves one snapshot per tenant; an injected failure exits non-zero and logs an alert | Not started | Not run |
| USG-005 | At `2026-12-01T00:00:00Z` the response reports `used: 0` and December bounds | Not started | Not run |
| USG-006 | `GET /v1/usage?period=2026-10` is rejected or ignored per the documented behavior, not silently honored | Not started | Not run |
| USG-007 | With a 200 µ$ call and the 6,750 µ$ token event, `totalAmountMicros = 6950` | Not started | Not run |
| USG-008 | Query plan uses the composite index; no per-event rows are fetched | Not started | Not run |

## API and backend approach

The response contract is in [api.md](../../api.md#get-v1usage). Implementation notes:

Single read query, parameterized by tenant and period:

```sql
SELECT t.id, t.plan_code, p.name, p.api_calls_limit, p.tokens_limit,
       s.status, s.cancel_at_period_end, s.current_period_end,
       COALESCE(u.api_calls_used, 0) AS api_calls_used,
       COALESCE(u.tokens_used, 0) AS tokens_used,
       COALESCE(SUM(e.amount_micros) FILTER (WHERE e.type = 'api_call'), 0)  AS api_calls_amount,
       COALESCE(SUM(e.amount_micros) FILTER (WHERE e.type = 'ai_tokens'), 0) AS tokens_amount,
       MAX(e.pricing_version) AS latest_pricing_version
FROM tenants t
JOIN plans p ON p.code = t.plan_code
LEFT JOIN subscriptions s ON s.tenant_id = t.id
LEFT JOIN tenant_period_usage u ON u.tenant_id = t.id AND u.period_start = $2
LEFT JOIN usage_events e ON e.tenant_id = t.id AND e.period_start = $2
WHERE t.id = $1
GROUP BY t.id, t.plan_code, p.name, p.api_calls_limit, p.tokens_limit,
         s.status, s.cancel_at_period_end, s.current_period_end,
         u.api_calls_used, u.tokens_used;
```

`pricingVersion` in the response is the version applied to new events (from the pricing module), not `MAX` of history; the `latest_pricing_version` column above is optional audit data and must not be presented as the pricing version of past totals.

Bigint handling: PostgreSQL returns `SUM(bigint)` as `numeric`; convert with `BigInt(String(value))` and emit JSON integers. Cached values are not used — the read must not serve stale totals.

**Period close job** (`scripts/jobs/close-periods.js`):

1. Determine the last closed period with the shared period helper, not `new Date()` arithmetic.
2. Select tenants with any event or counter row in that period.
3. For each tenant, aggregate per-type usage and amounts, collect distinct `pricing_version`s, and upsert `usage_period_snapshots` with `ON CONFLICT (tenant_id, period_start) DO UPDATE` so a re-run corrects an incomplete snapshot.
4. Retry a failed tenant up to 3 times with 250 ms / 1 s / 4 s delays plus jitter.
5. Log one JSON line per tenant failure: `{ level: "alert", job: "close-periods", tenantId, periodStart, error }`, with no secrets or payloads.
6. Exit `0` only if every tenant succeeded; otherwise exit `1` after processing all tenants.

The job is launchable by cron, `docker compose run`, or `npm run job:close-periods`; it must not be started by the web process.

## Delivery and handoff

| Task | Owner | Status | Verification / dependency |
| --- | --- | --- | --- |
| Aggregate read query | Pricing | Pending | Index usage check |
| Response mapper with bigint serialization | Pricing | Pending | Type assertions on all money fields |
| Route, controller, tenant error mapping | Pricing | Pending | 400/404/200 matrix |
| Snapshot migration | Platform | Pending | Migration re-run |
| Close-period job with retries and alerts | Platform | Pending | Double-run + injected failure test |
| Evidence for USG-007 and USG-004 | Verification | Pending | Transcript and job output |

Handoff note: reporting reads `tenant_period_usage` for counters but must not "repair" it from events. If counters and event sums disagree, that is a metering defect to report, and the response still reports stored counters while flagging the discrepancy in a log line.

## Decisions and revisions

- 2026-11-14: Current period only, deliberately, so the read path stays one indexed aggregate and the job, not the API, owns history.
- 2026-11-14: The close job upserts rather than inserts so a partial or failed run is correctable without deleting data.
- 2026-11-14: Counters are the authoritative `used` values; event sums are authoritative for money. A discrepancy is logged, not silently reconciled.
