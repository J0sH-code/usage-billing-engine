# Implement money math

**Use when:** computing a price, storing an amount, summing totals, or formatting money for a response or document.
**Owner role:** Pricing engineer (consumers may call, not copy).
**Requirement IDs it serves:** COST-001…008, USG-007.

## Inputs

- The pinned rates and canonical quantities in [contracts](../coordination/contracts.md#pinned-pricing-constants).
- The rounding rule in [ADR-0001](../decisions/0001-integer-money-micro-dollars.md).
- The quantity shape for the event type.

## Preconditions

- `src/config/pricing.js` is the only place rates exist.
- The validator has already rejected negative, non-integer or unsafe quantities.

## Procedure

1. Convert every quantity to `BigInt` immediately; never mix `Number` and `BigInt` in one expression.
2. For each priced category, compute `halfUp(quantity * rate, canonical)` where `halfUp(n, d) = (n + d / 2n) / d`.
3. Round each category once, then add the category results.
4. Store the total as an integer in a `bigint` column, with the pricing version.
5. For totals, `SUM` in SQL; convert the `numeric` result with `BigInt(String(value))`.
6. Serialize as a JSON integer after asserting it is within `Number.MAX_SAFE_INTEGER`.
7. Format for humans only at the edge: `(micros / 1_000_000).toFixed(6)` is acceptable for display, never for storage or comparison.
8. Test with the published example, a zero-quantity category, a one-unit quantity, a quantity that triggers rounding, and a large exact case.

## Output artifacts

- A pure pricing function with no I/O.
- Stored integer amounts and a version string.
- Tests asserting exact integer values, not approximate ones.

## Checklist

- [ ] No `parseFloat`, `Number(...)` on money, `toFixed` in arithmetic, or decimal literal rates.
- [ ] `BigInt` division only after adding half the denominator.
- [ ] Each category rounded before summation.
- [ ] Worked example returns 6,750 µ$.
- [ ] One API call returns 200 µ$.
- [ ] Totals are sums of stored amounts, not recomputations.
- [ ] Rate literals exist in one file.

## Failure modes and anti-patterns

- **Pooling token categories.** A single blended rate contradicts the brief and under- or over-charges.
- **Rounding the total once.** Line items then do not add up, and evidence cannot explain the figure.
- **Floats that "look right".** `0.1 + 0.2` problems appear only at scale and in evidence comparisons.
- **Re-pricing historical events.** Makes past totals change after a config edit.
- **`String` money in JSON.** Forces every client to parse and re-round.

## Handoff

Report the rates used, the pricing version, the exact test values, and any rounding case that required a decision.
If a rate had to change, stop: that requires an ADR and a version bump.
