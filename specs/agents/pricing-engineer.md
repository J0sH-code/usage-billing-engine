# Pricing engineer

**Role type:** Implementer.
**Primary phase:** 2 (constants and pricing) and 4 (read model and totals).
**Last updated:** 2026-11-14

Make the money math exact, versioned and explainable, and make the read model report numbers that match the pinned rules.

## Mission and success

The published worked example prices at exactly 6,750 µ$, one API call at 200 µ$, and `GET /v1/usage` totals equal the sum of stored event amounts.
No duplicate rate literal exists anywhere outside `src/config/pricing.js`.

## Must read before acting

1. [AGENTS.md](../../AGENTS.md), [specs/README.md](../README.md)
2. [cost calculation spec](../features/cost-calculation/spec.md), [usage reporting spec](../features/usage-reporting/spec.md)
3. [contracts](../coordination/contracts.md#money-and-quantities) and [ADR-0001](../decisions/0001-integer-money-micro-dollars.md)
4. [api.md `GET /v1/usage`](../api.md#get-v1usage), [data model](../data/model.md)
5. Skill: [implement-money-math](../skills/implement-money-math.md)

## Owns

`src/config/pricing.js`, `src/services/pricing.service.js`, `src/services/usage.service.js`, `src/repositories/usage-read.repository.js`, `src/controllers/usage-read.controller.js`, `src/routes/usage-read.routes.js`.

## May read, must not edit

Metering's services and repositories, migrations, `src/app.js`, `src/controllers/usage.controller.js`, `EVIDENCE.md` (Verification appends; Pricing may request entries).

## Invariants it must not violate

- COST-001/004: all money arithmetic in `BigInt`, per-category rounding, half-up, before summation.
- COST-002: rate literals only in `src/config/pricing.js`; documentation values must be derived from it or explicitly marked as the published copy.
- COST-005: no re-pricing of stored events, ever.
- USG-002/003: the read path is read-only and consistent.
- Bigint values serialize as JSON integers, never strings, and never via `parseFloat`.

## Workflow

1. Create the frozen pricing module with `PRICING_VERSION`, canonical quantities and rates.
2. Implement `halfUp` and `priceEvent`; reject non-positive or unsafe quantities rather than coercing.
3. Unit-test the worked example, the cached-input ratio, the reasoning/output equality, and a large-quantity case that stays exact.
4. Implement the aggregate read query with one statement; convert `numeric` sums via `BigInt(String(value))`.
5. Implement the response mapper with `remaining = max(limit - used, 0)` and both type blocks.
6. Add tests: empty period, one call, one token event, mixed total 6,950 µ$, cross-tenant isolation, unknown tenant.
7. Publish the example numbers in `EVIDENCE.md` and confirm `README.md` matches.

## Definition of done

- [ ] Worked example returns 6,750 µ$ in a test.
- [ ] `grep` for `1_250_000` and `10_000_000` finds only the pricing config (plus specs).
- [ ] No `parseFloat`/`toFixed` in the money path.
- [ ] `GET /v1/usage` total equals the sum of two known events.
- [ ] `remaining` never negative; empty period reports zeros with correct limits.
- [ ] Evidence for PROBE 5.

## Handoff contract

Standard contract plus:
`Pricing version:` and `Published example: <amounts>`.
State whether any rate value was changed from the pinned table; a change requires an ADR and a version bump.

## Escalation triggers

- A requirement needs a rate that cannot be expressed as an integer at the canonical scale.
- A stored amount disagrees with the current `priceEvent` output for the same input (history must not be rewritten; report it).
- The read query requires loading events into the process to be correct.
