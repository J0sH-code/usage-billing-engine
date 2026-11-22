# 0001. Integer money in micro-dollars

**Status:** Accepted.
**Date:** 2026-11-14
**Deciders:** specification baseline
**Affects:** COST-001…008, MET-005, USG-001/007, [data model](../data/model.md), [contracts](../coordination/contracts.md)

## Context

Token prices are fractions of a cent per token: $1.25 per million input tokens is $0.00000125 per token.
Cents cannot represent that. Binary floating point cannot represent either value exactly, and summing thousands of events compounds the error.
The brief requires integers ("cents / micro-units") and proof of correct totals.

## Decision

Store and return all money as integer **micro-dollars** (`1 USD = 1_000_000 µ$`), in `bigint` columns and JSON integers.
Rates are integer micro-dollars per canonical quantity: 1,000 calls, or 1,000,000 tokens.
Per-category amount is `floor((quantity × rate + canonical/2) / canonical)` computed with `BigInt`, which is half-up for positive integers.
Each category is rounded once, then summed. Totals are `SUM(amount_micros)` in SQL, never re-rounded.

## Consequences

- Exact arithmetic for any realistic month; no epsilon comparisons in tests.
- Every display of money needs explicit formatting from micro-dollars; `$0.006750` is not what JSON carries.
- Rates must be chosen so the integer value is meaningful at the canonical scale; a rate finer than 1 µ$ per million tokens cannot be expressed.
- Rounding happens per category per event, so an event's amount may differ by a few micro-dollars from pricing the unrounded sum. This is accepted and documented.
- Any future currency with different minor units needs a new decision; the model assumes a single USD-like scale.

## Alternatives considered

- **Cents only.** Rejected: per-token prices round to zero.
- **Floats or `numeric` decimals.** Rejected for arithmetic: floats are inexact, and `numeric` invites accidental string math and driver-dependent rounding.
- **Store unrounded numerators.** Rejected: totals would not match the published example and could not be explained per line.
- **Banker's rounding.** Rejected: half-up is easier to verify by hand in evidence and matches the published example.

## Verification

- `grep` shows no `parseFloat`, `toFixed`, or decimal literals used for money outside display formatting.
- The worked example in [cost calculation](../features/cost-calculation/spec.md) returns 6,750 µ$ in a test.
- `GET /v1/usage` returns JSON numbers (`6750`), not strings.
