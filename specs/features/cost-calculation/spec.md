# Cost calculation

**Document status:** Agreed from the capstone brief 2026-11-14; constants pinned and implementation reconciled 2026-11-22.
**Delivery status:** Done.
**Last updated:** 2026-12-23
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Turn quantities into money without floating-point drift, and encode the real-world token rules: cached input is cheaper, reasoning is billed as output, and categories carry different rates.

This feature owns the pinned pricing module, the per-event pricing function and the period cost rollup used by reporting.
It does not own ingestion, quota or plan prices.

## Current implemented behavior

Implemented in `src/config/pricing.js` (rates and `PRICING_VERSION`), imported by metering at insert time and by reporting for the applied version.
Amounts are stored on the event; reporting sums stored amounts in SQL.

## Implemented behavior

- **COST-001 — Integer money.** All amounts are integer micro-dollars; multiplication and half-up division use `BigInt`; a safe-integer guard rejects unrepresentable totals.
- **COST-002 — One pinned catalogue.** Rates and `pricing_version` exist only in `src/config/pricing.js` as frozen objects.
- **COST-003 — Category rates.** Input, cached input, output and reasoning are priced separately; reasoning uses the output rate.
- **COST-004 — Explicit rounding.** `halfUp(quantity × rate / canonical)` per category, summed after rounding.
- **COST-005 — Immutable pricing history.** `amount_micros` and `pricing_version` are written at ingestion and never recomputed.
- **COST-006 — Rollup.** Period cost is `SUM(amount_micros)` in SQL, per type and in total, serialized as JSON integers.
- **COST-007 — Published worked example.** The 1,200/800/300/200 event prices at 6,750 µ$; one call at 200 µ$.
- **COST-008 — No hidden fees.** Totals equal metered event amounts; plan price is informational.

## Proposals and open questions

- **Q7 — Rate source.** Constants stay in code rather than a pricing table.
- **Q8 — Currency and tax.** USD only, no tax, no rounding to cents.
- **Proposal (not agreed) — volume tiers / per-event rate snapshots.** Out of scope.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| COST-001 | No float money; large quantities exact | Verified | `test/pricing.test.js`; safe-integer guard reviewed |
| COST-002 | Rates exist in exactly one module | Verified | `grep` finds no rate literals outside `src/config/pricing.js` |
| COST-003 | Cached input 25% of input; reasoning equals output | Verified | Unit tests |
| COST-004 | `halfUp(1 × 1,250,000 / 1M) = 1`; `halfUp(500,000 × 312,500 / 1M) = 156,250` | Verified | Unit tests |
| COST-005 | Changing a rate leaves stored amounts unchanged | Verified | `test/acceptance.test.js` confirms historical `2025-01-v0` (`9,999 µ$`) + current `2026-11-v1` (`200 µ$`) sum verbatim to `10,199 µ$` without re-pricing |
| COST-006 | `GET /v1/usage` total equals the sum of two events | Verified | `6950 = 200 + 6750`, and equals the SQL sum |
| COST-007 | Published example prices at 6,750 µ$ | Verified | Unit test + live transcript |
| COST-008 | Total equals metered amounts only | Verified | Reporting test |

## API and backend approach

```js
const PRICING_VERSION = '2026-11-v1';
const CANONICAL = { calls: 1000n, tokens: 1000000n };
const RATES = Object.freeze({
  api_call:            200_000n,
  token_input:       1_250_000n,
  token_cached_input:  312_500n,
  token_output:     10_000_000n,
  token_reasoning:  10_000_000n
});
```

`priceEvent` is pure and synchronous. `toSafeInteger` converts to JSON only after the `BigInt` result is known to fit.
The rollup repository converts PostgreSQL `numeric` sums with `BigInt(String(value))` before emitting integers.

## Delivery and handoff

| Task | Owner | Status | Verification |
| --- | --- | --- | --- |
| Pinned pricing module | Pricing | Done | Grep for duplicates |
| `priceEvent` and `halfUp` | Pricing | Done | Worked-example tests |
| Safe-integer guard | Metering | Done | Guard in `pricing.js`; validator bounds quantities |
| Rollup SQL and serialization | Pricing | Done | Two-event total test |
| Publish example in `EVIDENCE.md` and README | Verification | Done | Numbers identical in code, spec, README, evidence |

## Decisions and revisions

- 2026-11-14: Micro-dollars over cents (ADR-0001).
- 2026-11-14: Per-category rounding then summation.
- 2026-11-14: Rates live in code.
- 2026-11-22: Added `toSafeInteger` so an impossible amount fails loudly instead of losing precision.
