# Cost calculation

**Document status:** Agreed from the capstone brief 2026-11-14; constants and rounding pinned.
**Delivery status:** Not started.
**Last updated:** 2026-11-14
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Turn quantities into money without floating-point drift, and encode the real-world token rules: cached input is cheaper, reasoning is billed as output, and categories carry different rates.
The arithmetic is small; the discipline is that it is exact, versioned, and auditable.

This feature owns the pinned pricing module, the per-event pricing function, and the period cost rollup used by reporting.
It does not own ingestion, quota, or plan prices (Pro's monthly list price belongs to tenancy).

## Current implemented behavior

Not implemented. There is no pricing module, no rates in configuration, and no amount column or total in code.

## Agreed pending behavior

- **COST-001 — Integer money.** Every amount, rate and total shall be an integer number of micro-dollars (`1 USD = 1_000_000 µ$`). No `Number` arithmetic shall be used for money; multiplication of quantity by rate shall use `BigInt`.
- **COST-002 — One pinned catalogue.** Rates and `pricing_version` shall exist only in `src/config/pricing.js`, exported as a frozen object. No rate may be hard-coded in a service, test fixture, SQL file or documentation example that is not derived from it.
- **COST-003 — Category rates.** Input, cached input, output and reasoning tokens shall each be priced at their own rate. Reasoning uses the output rate. Cached input uses a distinct, lower rate. Categories are summed after per-category rounding, never pooled and priced once.
- **COST-004 — Explicit rounding.** Each category amount shall be `halfUp(quantity × rate_micros / canonical_quantity)` with `canonical_quantity` of 1,000 for calls and 1,000,000 for tokens, implemented with `BigInt`. Half-up means adding `canonical/2` before integer division. No `toFixed`, `Math.round` on floats, or decimal strings.
- **COST-005 — Immutable pricing history.** The event amount and `pricing_version` shall be written at ingestion and never recalculated. Changing rates later affects only new events.
- **COST-006 — Rollup.** Period cost shall be `SUM(amount_micros)` over the period's events, exposed per usage type and in total, with the sum computed in SQL as `bigint` and serialized as an integer.
- **COST-007 — Published worked example.** The 1,200 input / 800 cached / 300 output / 200 reasoning event shall price at exactly 6,750 µ$ ($0.006750), and one API call at 200 µ$; both shall appear as tests and in `EVIDENCE.md`.
- **COST-008 — No hidden fees.** The total shall equal the sum of metered event amounts. Plan subscription price is informational in core and is not added to usage totals.

## Proposals and open questions

- **Q7 — Rate source.** Constants are pinned in code rather than in a `pricing` table. A table would allow operator changes without a deploy but needs effective dates, cache invalidation and an audit trail; not adopted for the capstone.
- **Q8 — Currency and tax.** USD only, no tax, no rounding to cents. Real invoicing would need a documented rounding point (per line, per invoice) that this spec deliberately avoids.
- **Proposal (not agreed) — volume tiers.** Tiered token pricing would require interval arithmetic per event and a new acceptance table; out of scope.
- **Proposal (not agreed) — storing rate snapshots per event.** Storing all four applied rates would make an event independently auditable without the config version. Considered redundant while pricing versions are immutable and retained.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| COST-001 | No money value is a float in code, JSON or a column; large quantities stay exact | Not started | Not run |
| COST-002 | `pricing_version` and all rates exist in exactly one module; a grep finds no duplicate literals | Not started | Not run |
| COST-003 | Cached input costs 25% of input at the same quantity; reasoning costs the same as output | Not started | Not run |
| COST-004 | `halfUp(1 × 1_250_000 / 1_000_000) = 1` and `halfUp(500_000 × 312_500 / 1_000_000) = 156_250` | Not started | Not run |
| COST-005 | Changing a rate constant leaves existing events' `amount_micros` unchanged | Not started | Not run |
| COST-006 | `GET /v1/usage` total equals the sum of two known events | Not started | Not run |
| COST-007 | The published example event prices at 6,750 µ$ | Not started | Not run; brief PROBE 5 |
| COST-008 | Total equals metered amounts with no subscription price added | Not started | Not run |

## API and backend approach

Constants (authoritative copy in [contracts](../../coordination/contracts.md#pinned-pricing-constants)):

```js
// src/config/pricing.js
const PRICING_VERSION = '2026-11-v1';
const CANONICAL = { calls: 1000n, tokens: 1000000n };
const RATES = Object.freeze({
  api_call:            200_000n, // µ$ per 1,000 calls
  token_input:       1_250_000n, // µ$ per 1,000,000 tokens
  token_cached_input:  312_500n,
  token_output:     10_000_000n,
  token_reasoning:  10_000_000n
});
```

Pricing function, pure and synchronous:

```js
function halfUp(numerator, denominator) {
  return (numerator + denominator / 2n) / denominator; // positive integers only
}

function priceEvent(input) {
  if (input.type === 'api_call') {
    return {
      amountMicros: Number(halfUp(BigInt(input.quantity) * RATES.api_call, CANONICAL.calls)),
      pricingVersion: PRICING_VERSION
    };
  }
  const t = input.tokens;
  const amount =
    halfUp(BigInt(t.input) * RATES.token_input, CANONICAL.tokens) +
    halfUp(BigInt(t.cached_input) * RATES.token_cached_input, CANONICAL.tokens) +
    halfUp(BigInt(t.output) * RATES.token_output, CANONICAL.tokens) +
    halfUp(BigInt(t.reasoning) * RATES.token_reasoning, CANONICAL.tokens);
  return { amountMicros: Number(amount), pricingVersion: PRICING_VERSION };
}
```

`Number` is acceptable only at the JSON boundary after the integer value is known to be within `MAX_SAFE_INTEGER`; `amount_micros` and quantities are `bigint` in PostgreSQL and integers in JSON. Add a guard that rejects a quantity that would exceed the safe integer range rather than silently losing precision.

Worked example (assert exactly):

| Category | Quantity | Rate (µ$ / 1M) | Arithmetic | Amount (µ$) |
| --- | --- | --- | --- | --- |
| input | 1,200 | 1,250,000 | 1,200 × 1,250,000 / 1,000,000 | 1,500 |
| cached input | 800 | 312,500 | 800 × 312,500 / 1,000,000 | 250 |
| output | 300 | 10,000,000 | 300 × 10,000,000 / 1,000,000 | 3,000 |
| reasoning | 200 | 10,000,000 | 200 × 10,000,000 / 1,000,000 | 2,000 |
| **Total** | 2,500 | | | **6,750** |

Display formatting (`$0.006750`) belongs to the read model or tests; never pass through `parseFloat` to produce it.

Repository responsibility: the rollup query groups by `type` and sums `amount_micros`; it must not load events into the application to add them.
`SUM(bigint)` returns `numeric` in PostgreSQL; the repository must convert with `BigInt(String(value))` and serialize as a JSON integer, not a string.

## Delivery and handoff

| Task | Owner | Status | Verification / dependency |
| --- | --- | --- | --- |
| Pinned pricing module with frozen constants | Pricing | Pending | Grep for duplicated rates |
| `priceEvent` and `halfUp` with BigInt | Pricing | Pending | Unit tests including the worked example |
| Safe-integer guard at the validator | Metering | Pending | Oversized quantity returns `422` |
| Rollup SQL and bigint serialization | Pricing | Pending | Two-event total test |
| Publish example in `EVIDENCE.md` and README | Verification | Pending | Numbers identical in all three places |

Handoff note: metering must import `priceEvent`; it must never compute an amount inline. Reporting must sum stored amounts; it must never re-price.

## Decisions and revisions

- 2026-11-14: Micro-dollars chosen over cents because per-token prices are fractions of a cent and integers must remain exact; see [ADR-0001](../../decisions/0001-integer-money-micro-dollars.md).
- 2026-11-14: Per-category rounding then summation chosen over summing raw numerators, so each line is independently explainable in evidence.
- 2026-11-14: Rates live in code, not the database, to keep pricing deterministic and reviewable in Git for the capstone.
