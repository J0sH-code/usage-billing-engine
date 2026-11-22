# Implement a Stripe webhook

**Use when:** adding a webhook route, verifying signatures, or handling a new Stripe event type.
**Owner role:** Billing engineer.
**Requirement IDs it serves:** BILL-003…007, BILL-012.

## Inputs

- The event types and effects in [stripe-billing](../features/stripe-billing/spec.md).
- The dedupe table and subscription mirror in [data/model](../data/model.md).
- `STRIPE_WEBHOOK_SECRET` and a test-mode secret key in the environment.

## Preconditions

- The raw-body route is mounted **before** `express.json()`.
- `stripe_events` and `subscriptions` are migrated.
- The Stripe CLI is installed for manual verification (`stripe listen`, `stripe trigger`).

## Procedure

1. Confirm mount order in `src/app.js`. If it is wrong, request the change from Platform; do not work around it by re-serializing the body.
2. In the controller, read `req.body` as a `Buffer` and `req.headers['stripe-signature']`.
3. `stripe.webhooks.constructEvent(raw, signature, secret)` inside `try`. On any failure return `400 invalid_signature` before touching the database.
4. Insert the event with `ON CONFLICT (id) DO NOTHING RETURNING id`.
5. If no row: read the existing status. `processed`/`ignored` → `200 duplicate`. `processing`/`failed` → continue.
6. Dispatch in a transaction. Each handler:
   - resolves the tenant from metadata, then customer ID, never creating one;
   - upserts the subscription by `tenant_id` / `stripe_subscription_id`;
   - updates `tenants.plan_code` only on an entitlement transition;
   - marks the event `processed` in the same transaction.
7. Unknown type → mark `ignored`, return `200 ignored`.
8. Unknown tenant → mark `ignored` with reason, emit an alert log, return `200 ignored`.
9. Handler error → roll back the state changes, leave the event `processing`, return `500`.
10. Verify: forged signature, replay, duplicate under a new event ID, handler failure then retry, deletion downgrade, and a `past_due` update.

## Output artifacts

- Webhook controller with verification and dedupe.
- Handler functions with idempotent upserts.
- Fixture tests per event type plus the failure matrix.

## Checklist

- [ ] Verification happens before any write.
- [ ] Raw body, never a re-serialized object.
- [ ] Dedupe by event ID, inserted before dispatch.
- [ ] Handlers are safe to run twice.
- [ ] Plan changes only from verified events.
- [ ] Unknown tenant acknowledged, not retried forever.
- [ ] No key, signature or payload in logs.
- [ ] Manual CLI replay recorded in evidence.

## Failure modes and anti-patterns

- **Parsing JSON globally then verifying.** Signature fails or, worse, verification is skipped.
- **Marking processed before handling.** A crash loses the update.
- **Trusting `metadata.plan_code` blindly.** Map the price to the plan; metadata is a fallback.
- **Returning 500 to an unknown event type.** Stripe retries a request that can never succeed.
- **Using `stripe trigger` output as proof of Checkout.** Triggered events are synthetic; record them as synthetic.

## Handoff

Report which events were handled with real CLI delivery versus fixtures, the dedupe behavior observed, and any Stripe shape that differed.
Never include secrets or full session URLs in the report.
