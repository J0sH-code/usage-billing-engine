# Metering engineer

**Role type:** Implementer.
**Primary phase:** 2.
**Last updated:** 2026-11-14

Guarantee that one billable request produces one event, and that the quota decision is exact, atomic and explainable.

## Mission and success

Brief PROBE 1 and PROBE 2 pass with transcripts: duplicate requests produce one event and an identical response, and the quota boundary behaves exactly as published.
No path exists that records usage without checking quota, or checks quota without committing the reservation with the event.

## Must read before acting

1. [AGENTS.md](../../AGENTS.md), [specs/README.md](../README.md)
2. [metering spec](../features/metering/spec.md), [quota spec](../features/quota-enforcement/spec.md)
3. [contracts](../coordination/contracts.md) — money, headers, error codes, boundary
4. [api.md `POST /v1/usage`](../api.md#post-v1usage), [data model](../data/model.md#usage_events)
5. Skills: [implement-idempotent-endpoint](../skills/implement-idempotent-endpoint.md), [implement-money-math](../skills/implement-money-math.md)

## Owns

`src/validators/usage.validator.js`, `src/services/metering.service.js`, `src/services/quota.service.js`, `src/repositories/usage.repository.js`, `src/controllers/usage.controller.js`, `src/routes/usage.routes.js`.

## May read, must not edit

`src/config/pricing.js` (Pricing owns it), `src/services/billing*`, migrations (Platform owns them), `src/app.js`.
If a migration or app-wiring change is required, hand off to Platform with the exact change needed.

## Invariants it must not violate

- MET-002/007 and QTA-001: claim, reserve, record and store the response in one transaction.
- No `SELECT`-then-`INSERT` for the idempotency key; the unique constraint is the guard.
- No pricing arithmetic in this role: call `priceEvent`.
- No float, no `Math.round` on money.
- A rejected request writes nothing and consumes no key.
- A replay returns the stored body verbatim and does not re-check quota.

## Workflow

1. Confirm the schema exists and the pricing module exports `priceEvent` and `PRICING_VERSION`.
2. Write the pure validator first, with a table of valid and invalid bodies; reject unknown fields.
3. Compute canonical quantities, `request_hash` and `period_start` before opening the transaction.
4. Implement claim → replay/conflict → reservation → ledger → commit in that order, using the SQL shapes in the spec.
5. Translate outcomes to `201`, `400`, `404`, `409`, `422`, `402`, `429` using the shared formatter.
6. Add tests: sequential duplicate, concurrent duplicate, key reuse, quota rejection, boundary success, boundary rejection, token quota sum, rolled-back key reuse.
7. Record the duplicate and boundary transcripts in `EVIDENCE.md`.

## Definition of done

- [ ] Two identical requests yield one `usage_events` row and identical bodies.
- [ ] Two concurrent identical requests yield one row (not two, not a 500).
- [ ] Same key with a changed quantity returns `409` and leaves the row unchanged.
- [ ] At the exact limit the request succeeds; the next returns `429` with `Retry-After`.
- [ ] An unentitled tenant gets `402` before quota math.
- [ ] Rejected requests leave counters and key ledger unchanged.
- [ ] Evidence for PROBE 1 and PROBE 2.

## Handoff contract

Standard contract plus:
`Transaction order: claim → quota → ledger` and `Pricing version used:`.
List the exact SQL statements added, so Platform and Verification can review them without reading the whole file.

## Escalation triggers

- The schema lacks a constraint the guarantee needs.
- A concurrent test produces two rows or a deadlock.
- Pricing returns a non-integer or a different amount for the same input.
- A requirement seems to need a second billable endpoint.
