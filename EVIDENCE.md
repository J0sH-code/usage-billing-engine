# Evidence

Every entry below comes from a run in this working tree on 2026-11-22.
Anything that was not exercised is named in [Not verified](#not-verified) rather than implied.

## Environment

| Item | Value |
| --- | --- |
| Node.js | `v24.11.1` |
| npm | `11.6.2` |
| PostgreSQL | `PostgreSQL 18.4` on `127.0.0.1:5433` (compose file pins PostgreSQL 16) |
| Databases | `usage_billing_engine` (dev), `usage_billing_test` (acceptance) |
| Command | `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/usage_billing_test npm test` |

Full suite result:

```text
ℹ tests 50
ℹ suites 0
ℹ pass 50
ℹ fail 0
ℹ skipped 0
ℹ duration_ms 6763.0911
```

Without `TEST_DATABASE_URL`, `npm test` runs 32 unit assertions and skips 18 database-backed checks.

## Gate 1 — setup

`npm run migrate` (first run) applied the ordered schema; the second run was a no-op:

```text
applied 202611140001_plans_and_tenants.sql
applied 202611140002_usage.sql
applied 202611140003_stripe.sql
applied 202611140004_period_snapshots.sql
applied 202611220005_usage_event_constraint_fix.sql
Done: 5 applied, 0 already present.

skip    202611140001_plans_and_tenants.sql (already applied)
skip    202611140002_usage.sql (already applied)
skip    202611140003_stripe.sql (already applied)
skip    202611140004_period_snapshots.sql (already applied)
skip    202611220005_usage_event_constraint_fix.sql (already applied)
Done: 0 applied, 5 already present.
```

`npm run seed` twice reported `Seed completed: 2 plans, 2 demo tenants.` each time; afterwards:

```text
2 plans, 2 tenants
free calls=1000 tokens=100000 price_micros=0
pro calls=50000 tokens=5000000 price_micros=49000000
```

`GET /health` with the server running:

```json
{"status":"ok","service":"usage-billing-engine","database":"up","timestamp":"2026-11-22T15:13:26.775Z"}
```

`202611220005` corrects the original `api_calls > 0` column check, which rejected valid `ai_tokens` rows (`api_calls = 0`). The type/quantity consistency check is unchanged.

## Metering — MET-001 … MET-010

| Requirement | Check and result |
| --- | --- |
| MET-001 | `test/validator.test.js` key bounds; `test/acceptance.test.js` "a missing Idempotency-Key is rejected before any write" → `400 invalid_idempotency_key`, 0 events |
| MET-002 | "concurrent duplicates produce one event and one response body": 6 parallel requests with one key → all `201`, 1 event row, 5 replay headers |
| MET-003 | "a sequential duplicate returns the stored body verbatim": identical raw response text (422 bytes), `Idempotency-Replayed: true` |
| MET-004 | "key reuse with a different quantity returns 409": `409 idempotency_key_reuse`, 1 event, counter unchanged |
| MET-005 | "the token example stores 2,500 quantity and 6,750 µ$" |
| MET-006 | "invalid bodies return 422 with field details and write nothing": unknown field, string quantity, negative token |
| MET-007 | "a quota-rejected key is reusable after an upgrade": `429`, upgrade to pro, same key → `201` |
| MET-008 | "the same literal key is independent per tenant": both tenants `201`, two distinct event IDs |
| MET-009 | First-use body contains `usageEventId`, `amountMicros`, both quota blocks, `recordedAt` |
| MET-010 | "reordered JSON keys replay; a changed payload conflicts": reordered body → replayed identical body; changed token → `409` |

Transaction shape (`src/services/metering.js`): `BEGIN` → `INSERT … ON CONFLICT DO NOTHING RETURNING` → entitlement → conditional counter upsert → `idempotency_keys` insert → `COMMIT`, with `ROLLBACK` on every rejection so the key stays reusable.

Live transcript (dev database, Pro tenant):

```text
POST /v1/usage  Idempotency-Key: evidence-probe5-1
HTTP/1.1 201 Created
{"amountMicros":6750,"currency":"USD","periodEnd":"2026-12-01","periodStart":"2026-11-01",
 "pricingVersion":"2026-11-v1","quantity":2500,
 "quota":{"apiCalls":{"limit":50000,"remaining":50000,"used":0},
          "tokens":{"limit":5000000,"remaining":4997500,"used":2500}},
 "recordedAt":"2026-11-22T15:13:26.988Z","tenantId":"2222…","type":"ai_tokens",
 "usageEventId":"afaba13f-1012-4bdf-96eb-c5d95779d648"}

Repeat with the same key and payload:
HTTP/1.1 201 Created
Idempotency-Replayed: true
<identical 422-byte body>

Same key, different token quantities: 409
Rows with that key: events=1
```

## Quota enforcement — QTA-001 … QTA-009

| Requirement | Check and result |
| --- | --- |
| QTA-001 | Quota reservation runs after the claim inside the same transaction; rejection test leaves event count and counters unchanged |
| QTA-002 | "999 + 1 is allowed; the next call is 429 with Retry-After": `201` then `429`, `used=1000 limit=1000 requested=1 remaining=0` |
| QTA-002 (oversize) | "an oversized token request is rejected in full": 99,000 used + 2,500 requested → `429`, counter still 99,000 |
| QTA-003 | `429` body carries `quotaType`, `used`, `limit`, `requested`, `remaining`, `resetsAt`; `Retry-After` > 0 |
| QTA-004 | "a past_due subscription returns 402 before quota math": `402 payment_required`, `quotaType: subscription`, no event |
| QTA-005 | `test/period.test.js` month edges, year rollover, leap year; counters are keyed by `(tenant_id, period_start)` |
| QTA-006 | Message: `Monthly API call quota exceeded: 1000 of 1000 used, 1 requested. Resets 2026-12-01T00:00:00.000Z.` |
| QTA-007 | Upgrade at 1,000/1,000 allows the next call against Pro limits without a counter reset (MET-007 test) |
| QTA-008 | Rejected requests leave counters at their previous non-negative value; schema checks forbid negatives |
| QTA-009 | The 2,500-token event consumes exactly 2,500 tokens |

The reservation is one conditional statement, so two concurrent requests at 999/1,000 cannot both succeed:

```sql
INSERT INTO tenant_period_usage (tenant_id, period_start, api_calls_used, tokens_used)
SELECT $1, $2::date, $3::bigint, $4::bigint
WHERE $3::bigint <= $5::bigint AND $4::bigint <= $6::bigint
ON CONFLICT (tenant_id, period_start) DO UPDATE
SET api_calls_used = tenant_period_usage.api_calls_used + EXCLUDED.api_calls_used,
    tokens_used = tenant_period_usage.tokens_used + EXCLUDED.tokens_used
WHERE tenant_period_usage.api_calls_used + EXCLUDED.api_calls_used <= $5::bigint
  AND tenant_period_usage.tokens_used + EXCLUDED.tokens_used <= $6::bigint
RETURNING api_calls_used, tokens_used;
```

## Cost calculation — COST-001 … COST-008

| Requirement | Check and result |
| --- | --- |
| COST-001 | `priceEvent` uses `BigInt`; `toSafeInteger` refuses amounts above `Number.MAX_SAFE_INTEGER` |
| COST-002 | `grep -rn "200_000\|1_250_000\|312_500\|10_000_000" src test` finds no rate outside `src/config/pricing.js` (one test asserts the derived 200,000 µ$ total) |
| COST-003 | "cached input is 25% of the input rate" (1,000 vs 250 µ$); "reasoning is priced at the output rate" |
| COST-004 | `halfUp(1 × 1,250,000 / 1,000,000) = 1`; `halfUp(500,000 × 312,500 / 1,000,000) = 156,250` |
| COST-005 | Stored amounts are never recomputed by any read path. **Not exercised by changing a rate at runtime.** |
| COST-006 | `GET /v1/usage` total equals `SUM(amount_micros)` (`200 + 6750 = 6950`) |
| COST-007 | Worked example = 6,750 µ$; one call = 200 µ$ (unit test + live transcript above) |
| COST-008 | Total equals metered event amounts; plan price is never added |

## Usage reporting — USG-001 … USG-008

| Requirement | Check and result |
| --- | --- |
| USG-001 | Response contains plan, subscription status, period, both usage blocks, total, currency, `pricingVersion`, `asOf` |
| USG-002 | Read path performs no writes; a rejected request changes no reported field |
| USG-003 | Counters and amounts come from one aggregate statement. **No concurrent-ingestion test was run.** |
| USG-004 | Close job run twice → one snapshot for the closed period, total 200 µ$ |
| USG-005 | Period helper returns new bounds at the first instant of a month (unit tests); counters are per period |
| USG-006 | `GET /v1/usage?period=2026-01` returns the current period (parameter ignored) |
| USG-007 | `totalAmountMicros = 6950` for the 200 µ$ call + 6,750 µ$ token event, and equals the SQL sum |
| USG-008 | `EXPLAIN` shows `Index Scan using idx_usage_events_tenant_period`; no per-event rows are loaded into Node |

Live read after PROBE 5:

```json
{"asOf":"2026-11-22T15:13:27.316Z","currency":"USD",
 "period":{"end":"2026-12-01","resetsAt":"2026-12-01T00:00:00.000Z","start":"2026-11-01"},
 "plan":{"code":"pro","name":"Pro"},"pricingVersion":"2026-11-v1",
 "subscription":{"cancelAtPeriodEnd":false,"currentPeriodEnd":"2026-12-22T15:13:23.350Z","status":"active"},
 "tenantId":"22222222-2222-4222-8222-222222222222","totalAmountMicros":6750,
 "usage":{"apiCalls":{"amountMicros":0,"limit":50000,"remaining":50000,"used":0},
          "tokens":{"amountMicros":6750,"limit":5000000,"remaining":4997500,"used":2500}}}
```

`EXPLAIN` output:

```text
Aggregate  (cost=8.17..8.18 rows=1 width=32)
  ->  Index Scan using idx_usage_events_tenant_period on usage_events e
        Index Cond: ((tenant_id = '…'::uuid) AND (period_start = '2026-11-01'::date))
```

## Tenancy — TEN-001 … TEN-008

| Requirement | Check and result |
| --- | --- |
| TEN-001 | Seeded `plans` query shows Free 1,000/100,000/0 and Pro 50,000/5,000,000/49,000,000 µ$ |
| TEN-002 | "one tenant cannot read another tenant's usage"; tenant header failures return `400`/`404` |
| TEN-003 | A `planCode` body field is rejected as an unknown field (`422`); plans are never read from requests |
| TEN-004 | Free tenant has no subscription row and reports `status: "active"`, `currentPeriodEnd: null` |
| TEN-005 | `test/entitlement.test.js` status matrix; `past_due` request returns `402` |
| TEN-006 | "the subscription plan wins a deliberate mismatch": subscription `free` vs tenant `pro` → response and quota use Free limits, and a `plan_mismatch` alert line is emitted |
| TEN-007 | Seed run twice → 2 plans, 2 tenants |
| TEN-008 | Plan numbers agree in `plans`, README and `GET /v1/usage` |

## Brief probes

| Probe | Result |
| --- | --- |
| PROBE 1 — same request twice, one key | Pass (sequential and 6-way concurrent; one event, mirrored body) |
| PROBE 2 — quota boundary | Pass (999 used → `201`; 1,000 used → `429` with `Retry-After`) |
| PROBE 3 — Stripe Checkout | **Blocked**: billing is not implemented and no Stripe account/CLI is configured |
| PROBE 4 — forged/replayed webhook | **Blocked**: no webhook route exists |
| PROBE 5 — pinned token rules | Pass (6,750 µ$, `GET /v1/usage` matches) |

## Not verified

- **Stripe billing (BILL-001 … BILL-012):** no implementation. The `stripe` dependency is installed for the future feature only.
- **USG-003** concurrent ingestion vs. read: single-statement design reviewed, no race test.
- **COST-005** rate-change immutability: no runtime rate change was performed.
- **USG-004 / PLAT-003** failure path: the retry, alert line and non-zero exit are implemented but no failure was injected.
- **MET-003 after a plan change:** replay returns the stored body by construction; the specific scenario was not exercised.
- Docker build and `docker compose up` were not run on this machine (a native PostgreSQL 18 instance was used instead).

## Secret check

`git grep` finds no real credentials; `.env` is ignored and `.env.example` contains only placeholders such as `sk_test_replace_me`, `whsec_replace_me` and `price_replace_me`.
