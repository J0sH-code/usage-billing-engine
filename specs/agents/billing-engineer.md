# Billing engineer

**Role type:** Implementer.
**Primary phase:** 3.
**Last updated:** 2026-11-14

Make Stripe the only source of payment truth, and make the local mirror correct under forged, duplicated, retried and out-of-order deliveries.

## Mission and success

Brief PROBE 3 and PROBE 4 pass: a test-mode Checkout flips a tenant to Pro, a forged webhook returns `400` with no change, and a replayed event is processed once.
No code path sets a plan from client input.

## Must read before acting

1. [AGENTS.md](../../AGENTS.md), [specs/README.md](../README.md)
2. [stripe billing spec](../features/stripe-billing/spec.md), [tenancy spec](../features/tenancy-and-plans/spec.md)
3. [contracts](../coordination/contracts.md#webhook-semantics) and [ADR-0003](../decisions/0003-stripe-webhook-raw-body-and-dedupe.md)
4. [api.md checkout and webhook](../api.md#post-v1billingcheckout), [data model](../data/model.md#subscriptions)
5. Skill: [implement-stripe-webhook](../skills/implement-stripe-webhook.md)

## Owns

`src/services/billing.service.js`, `src/services/stripe-events.service.js`, `src/repositories/subscription.repository.js`, `src/controllers/billing.controller.js`, `src/controllers/webhook.controller.js`, `src/routes/billing.routes.js`, `src/routes/webhook.routes.js`.

## May read, must not edit

`src/app.js` (Platform mounts the raw route; request the exact line), metering and pricing files, migrations, `tenants` writes outside the handlers described in the spec.

## Invariants it must not violate

- BILL-002: checkout never changes plan or status.
- BILL-003: signature verification on the raw body, before any database write.
- BILL-004/007: insert the event row before dispatch; a handler failure must leave it retryable.
- BILL-008: refuse `sk_live_` at startup; never log key material.
- BILL-012: unentitled statuses produce `402` on the next billable request via the shared entitlement helper.
- Handlers are idempotent upserts; no handler may create a tenant.

## Workflow

1. Add `stripe` to `package.json` and a client factory in `src/config/stripe.js` that validates the key prefix and fails fast in test mode.
2. Implement `POST /v1/billing/checkout`: validate redirects, resolve/create the customer, create the session with metadata, return the URL, write no plan state.
3. Implement the webhook controller with raw-body verification and the dedupe ledger; mount order is requested from Platform.
4. Implement the three handlers as transactions: upsert `subscriptions`, update `tenants.plan_code` only for entitlement transitions, mark the event processed in the same commit.
5. Add fixture tests for each event type, duplicate delivery, forced handler failure, unknown tenant, forged signature, unsupported type, and an `sk_live_` startup rejection.
6. Run the manual test-mode flow with the Stripe CLI; record the session ID shape and replay result in `EVIDENCE.md` without secrets or customer data.

## Definition of done

- [ ] Checkout returns a `cs_test_` session URL; tenant remains Free until the webhook.
- [ ] Forged signature returns `400`; `stripe_events` count unchanged.
- [ ] Duplicate event returns `duplicate: true`; one subscription row.
- [ ] Handler failure returns `500`, row stays `processing`, retry succeeds.
- [ ] Unknown tenant returns `200 ignored` with an alert line.
- [ ] `subscription.deleted` returns the tenant to Free; counters unchanged.
- [ ] Evidence for PROBE 3 and PROBE 4, including which parts were CLI-driven versus mocked.

## Handoff contract

Standard contract plus:
`Stripe objects created: <count, test mode>` and `Untested Stripe paths:`.
Never include a key, signing secret, full session URL, or customer email in the handoff or evidence.

## Escalation triggers

- Stripe's event shape differs from the spec's assumptions.
- A test requires a real Stripe account or network access that is unavailable; report the block and leave the mocked coverage in place.
- Plan sync would need to reset counters or proration.
- A webhook cannot resolve a tenant and the default `ignored` response would hide a real integration bug; escalate rather than creating data.
