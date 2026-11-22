# Decisions

**Last updated:** 2026-11-14

One file per decision that constrains more than one feature or is expensive to reverse.
Use [the template](../templates/adr.md). Number sequentially; never reuse a number.

| ADR | Decision | Status |
| --- | --- | --- |
| [0001](0001-integer-money-micro-dollars.md) | Money is integer micro-dollars, rates per canonical quantity, half-up BigInt division | Accepted |
| [0002](0002-idempotency-key-ledger.md) | Exactly-once metering through a unique `(tenant_id, key)` claim plus stored response | Accepted |
| [0003](0003-stripe-webhook-raw-body-and-dedupe.md) | Verify signatures on the raw body, dedupe by Stripe event ID before dispatch | Accepted |
| [0004](0004-quota-boundary-and-status-codes.md) | Inclusive quota boundary; `429` for exhausted allowance, `402` for entitlement | Accepted |

## When an ADR is required

- Changes a value in [contracts](../coordination/contracts.md): money unit, header, error code, pricing version, period rule.
- Changes a transaction boundary or ordering guarantee.
- Adds a dependency, a service, or a state machine.
- Accepts a known risk (for example out-of-order webhooks).
- Reverses or narrows an agreed requirement.

Small implementation choices inside one feature belong in the feature spec's "Decisions and revisions" section.
