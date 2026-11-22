# 0003. Stripe webhooks: raw-body verification, ID dedupe before dispatch

**Status:** Accepted.
**Date:** 2026-11-14
**Deciders:** specification baseline
**Affects:** BILL-003…007, TEN-003/004/005, [stripe billing](../features/stripe-billing/spec.md)

## Context

Stripe signs the exact bytes it sends. Any middleware that parses and re-serializes JSON changes those bytes, so verification fails or, worse, a handler trusts an unverified object.
Stripe also delivers events at least once, can retry after a timeout, and does not guarantee ordering.
The brief requires forged events to be rejected with `400` and duplicate deliveries to be processed once.

## Decision

1. Mount the webhook route with `express.raw({ type: 'application/json' })` **before** `express.json()`, and verify with `stripe.webhooks.constructEvent(rawBody, signature, STRIPE_WEBHOOK_SECRET)`.
2. On verification or parse failure, return `400` before touching the database.
3. Insert `stripe_events (id, …)` with `ON CONFLICT (id) DO NOTHING` before dispatch; an already-`processed`/`ignored` ID returns `200 duplicate`.
4. Handlers are idempotent upserts keyed by Stripe customer/subscription IDs, run in a transaction with the plan update, and mark the event processed in the same commit.
5. Handler exceptions return `500` with the event left unprocessed so Stripe's retry re-attempts it.
6. Unsupported event types are recorded `ignored` and acknowledged with `200`.

## Consequences

- Forgeries cannot create state; replays cannot double-apply.
- A handler timeout produces a retry rather than a lost update.
- An event that always fails will be retried by Stripe for its retry window and then appear `failed` locally; operators must inspect it. No dead-letter queue exists in core.
- Deduplication is by event ID, not payload, so two distinct events describing the same state are both processed — handlers must therefore be idempotent.
- Out-of-order delivery remains a risk: a stale `updated` after `deleted` can resurrect a subscription. This is accepted and recorded as Q9.
- The raw payload is stored for audit and must never be logged or returned.

## Alternatives considered

- **Parse then `JSON.stringify` for verification.** Rejected: signature is over bytes, and re-serialization is not byte-stable.
- **Dedupe on a hash of the payload.** Rejected: legitimately repeated state changes with different event IDs would be dropped.
- **Mark processed before running the handler.** Rejected: a crash would lose the update forever.
- **Ignore unknown tenants silently with `400`.** Rejected: Stripe would retry forever; `200 ignored` plus an alert is the safe acknowledgement.

## Verification

- Forged signature test asserts `400` and unchanged rows.
- Replay test asserts `duplicate: true` and one state change.
- Forced handler failure test asserts `500`, `status = 'processing'`, then success on retry.
