# Stripe billing

**Document status:** Agreed from the capstone brief 2026-11-14; implemented and verified via automated tests 2026-12-23 (live Stripe CLI/Dashboard session unrun locally).
**Delivery status:** Done (automated; live CLI pending local Stripe credentials).
**Last updated:** 2026-12-23
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Let a tenant move from Free to Pro through Stripe Checkout in test mode, and keep the local plan/status mirror correct using only signature-verified, deduplicated webhook events.
Payment truth is Stripe's; this service mirrors it and never guesses.

This feature owns Checkout session creation, the raw-body webhook endpoint, the Stripe event dedupe ledger, and the subscription/plan state transitions.
It does not own usage, quota or pricing.

## Current implemented behavior

Implemented across `src/config/stripe.js`, `src/config/env.js` (`BILL-008` startup guard), `src/validators/billing.js`, `src/repositories/subscription.repository.js`, `src/services/billing.service.js`, `src/services/stripe-events.service.js`, `src/controllers/billing.controller.js`, `src/controllers/webhook.controller.js`, `src/routes/billing.routes.js`, `src/routes/webhook.routes.js`, and wired into `src/app.js` with `POST /webhooks/stripe` (`express.raw`) mounted before `express.json()`.

Verified in `test/billing-unit.test.js`, `test/billing.acceptance.test.js`, and live against a running `node src/server.js` + PostgreSQL 18 via `scripts/probes/stripe-billing-probe.js` using the real official Stripe Node SDK (`stripe@14.25.0`, pinned `apiVersion: '2023-10-16'`), OpenAPI-shaped fixtures (`test/fixtures/stripe.js`), an in-process `Stripe.HttpClient` (`test/helpers/stripe-mock.js`) / loopback HTTP mock (also compatible with official `stripe/stripe-mock`), and real HMAC-SHA256 webhook verification over raw HTTP bytes (`75/75` full suite passing; `39/39` unit tests passing without a database). Hosted Stripe Dashboard Checkout UI and authenticated `stripe listen` cannot be run from the Philippines due to Stripe regional account availability.

## Agreed pending behavior

- **BILL-001 — Checkout creation.** `POST /v1/billing/checkout` shall create a test-mode Checkout session for a purchasable plan, attach `client_reference_id` and `metadata.tenant_id` / `metadata.plan_code`, reuse or create the tenant's Stripe customer, and return the session ID and URL.
- **BILL-002 — No state change on checkout.** Creating a session shall not alter `tenants.plan_code` or `subscriptions`. Only a verified webhook may do that.
- **BILL-003 — Raw-body verification.** The webhook shall verify `Stripe-Signature` against the exact raw request body and `STRIPE_WEBHOOK_SECRET`. A missing, wrong or stale signature, or an unparseable payload, shall return `400 invalid_signature` and write nothing.
- **BILL-004 — Event dedupe.** The Stripe event ID shall be inserted before dispatch. An ID already marked processed shall return `200 {"received":true,"duplicate":true}` without re-running the handler.
- **BILL-005 — Handled events.** `checkout.session.completed` shall attach the subscription and activate the purchased plan; `customer.subscription.updated` shall mirror plan, status and period dates; `customer.subscription.deleted` shall mark the subscription canceled and return the tenant to `free`.
- **BILL-006 — Idempotent handlers.** Each handler shall be an upsert keyed by Stripe customer/subscription IDs. Re-delivery under a different event ID, or out-of-order arrival, must produce the same final state as one delivery.
- **BILL-007 — Failure semantics.** A handler exception shall return `500`, leave the event unprocessed, and allow a later retry to complete. A verified event with no resolvable tenant shall return `200` with `ignored: true`, `reason: "unknown_tenant"`, and an alert log line.
- **BILL-008 — Test mode only.** The service shall refuse to start when `STRIPE_SECRET_KEY` is present but not prefixed `sk_test_`. No live key, live price, or live webhook secret may be used.
- **BILL-009 — Safe redirects.** `successUrl` and `cancelUrl` shall be absolute `http(s)` URLs; outside production they must resolve to loopback. Invalid values return `400 invalid_redirect_url` before any Stripe call.
- **BILL-010 — Missing configuration.** With no Stripe configuration, checkout shall return `503 billing_not_configured`; the webhook shall return `503` rather than accepting unverifiable events.
- **BILL-011 — Downgrade behavior.** On `customer.subscription.deleted`, the tenant returns to `free` immediately and existing usage counters are kept; the next request is evaluated against Free limits.
- **BILL-012 — Payment failure.** A subscription moving to `past_due`, `unpaid` or `paused` shall make the tenant unentitled, producing `402` on the next billable request without changing its counters.

## Proposals and open questions

- **Q9 — Out-of-order events.** Handlers apply the event's own state; a stale `updated` arriving after `deleted` could resurrect a canceled subscription. The proposed guard is to compare Stripe's `created` timestamp or subscription status precedence, and is not yet agreed. Until then, the accepted risk is documented in the README limitations.
- **Q10 — Customer portal.** A Billing Portal session endpoint would let tenants fix payment themselves. Not in core; `402` messages currently point at checkout.
- **Q11 — Proration and upgrades mid-cycle.** Explicitly out of scope; Stripe may compute proration, but the service does not model credit or usage resets.
- **Proposal (not agreed) — reconciliation job.** A nightly comparison of local subscriptions with Stripe would catch missed webhooks. Stretch goal; needs Stripe API pagination and alerting.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| BILL-001 | A Free tenant receives a `checkout.stripe.com` test URL and the session carries its tenant ID | Verified (real SDK + fixture `HttpClient`) | `test/billing-unit.test.js` + `test/billing.acceptance.test.js` (`POST /v1/billing/checkout`, customer reuse, `Stripe-Version` header & error fixture parsing) |
| BILL-002 | After checkout creation, `GET /v1/usage` still reports Free | Verified | `test/billing.acceptance.test.js` asserts `plan.code === 'free'` and `0` subscription rows |
| BILL-003 | A forged signature returns `400` and leaves plan/status unchanged | Verified (real SDK HMAC) | `test/billing.acceptance.test.js` forged & missing signature test (PROBE 4) |
| BILL-004 | Replaying a processed event returns `duplicate: true` and applies nothing twice | Verified (real SDK HMAC) | `test/billing.acceptance.test.js` replay test (PROBE 4) |
| BILL-005 | Test Checkout flips the tenant to `pro`; `GET /v1/usage` shows Pro limits | Verified (automated; live CLI unrun) | `test/billing.acceptance.test.js` signed `checkout.session.completed` test (PROBE 3) |
| BILL-006 | Duplicate `subscription.updated` events leave one subscription row with the latest status | Verified | `test/billing.acceptance.test.js` distinct event-ID test |
| BILL-007 | A forced handler error returns `500`; a retry processes and marks the event processed | Verified | `test/billing.acceptance.test.js` fault-injected hook + retry + unknown tenant + unsupported event tests |
| BILL-008 | Starting with an `sk_live_` key fails fast with a clear message and no secret in the log | Verified | `test/billing-unit.test.js` + `STRIPE_SECRET_KEY=sk_live_... node -e "require('./src/app')"` exited `1` |
| BILL-009 | An external redirect URL in development returns `400` | Verified | `test/billing-unit.test.js` + `test/billing.acceptance.test.js` |
| BILL-010 | Without Stripe env, checkout returns `503` and makes no network call | Verified | `test/billing.acceptance.test.js` + live server probe (`503 billing_not_configured` on both routes) |
| BILL-011 | `subscription.deleted` returns the tenant to Free limits on the next read | Verified | `test/billing.acceptance.test.js` asserts Free limits, `canceled` status, and preserved counters |
| BILL-012 | `past_due` yields `402` and counters are unchanged | Verified | `test/billing.acceptance.test.js` signed `past_due` update + `POST /v1/usage` → `402` |

## API and backend approach

Contracts are in [api.md](../../api.md#post-v1billingcheckout) and [api.md](../../api.md#post-webhooksstripe). Implementation notes below are binding.

**Environment:** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID_PRO`, `APP_BASE_URL`. Never read a price from the request; resolve it from `plans.stripe_price_id` or the pinned env mapping, and fail closed if absent.

**Middleware order.** In `src/app.js`:

```js
app.post('/webhooks/stripe', express.raw({ type: 'application/json' }), stripeWebhookController);
app.use(express.json());
```

The raw route must be registered before the JSON parser, otherwise verification fails on `req.body` being an object. Do not re-serialize a parsed object to verify.

**Checkout flow.**

1. Resolve tenant; load the plan; require `is_purchasable` and a Stripe price.
2. Validate redirect URLs; resolve the Stripe customer (existing `subscriptions.stripe_customer_id`, else search by email, else create) and persist the customer ID with `ON CONFLICT` behavior that never creates a second subscription row for the tenant.
3. Create the session with `mode: 'subscription'`, `line_items: [{ price, quantity: 1 }]`, the validated URLs, and metadata.
4. Return `200`; do not write plan state.

**Webhook flow.**

1. `stripe.webhooks.constructEvent(rawBody, signature, secret)` inside `try`; on failure return `400` before any DB call.
2. `INSERT INTO stripe_events (id, type, api_version, status, payload) VALUES (…) ON CONFLICT (id) DO NOTHING RETURNING id`.
3. If no row returned: read the existing row. `processed` or `ignored` → `200 duplicate`. `processing` or `failed` → continue to dispatch (a failed event may be retried safely; handlers are idempotent).
4. Dispatch by type. Each handler runs in one transaction and upserts `subscriptions`, then updates `tenants.plan_code` when the status is entitlement-bearing; on unentitled statuses the plan stays as-is or returns to `free` per BILL-011.
5. Mark the event `processed` (or `ignored`) and commit; return `200`.

**Tenant resolution for events.** Prefer `metadata.tenant_id` from the session/subscription; fall back to `subscriptions.stripe_customer_id`; otherwise ignore with an alert. Never create a tenant from a webhook.

**State transitions.**

| Event | Local effect |
| --- | --- |
| `checkout.session.completed` | Set `stripe_subscription_id` (and customer if new), plan from metadata, status `active` or `trialing` from the subscription, mirror period dates |
| `customer.subscription.updated` | Mirror plan, status, `cancel_at_period_end`, period dates; keep tenant plan aligned with entitlement |
| `customer.subscription.deleted` | Status `canceled`; tenant plan `free`; retain the row and usage history |

`tenants.plan_code` is set from the plan that the price maps to, not from arbitrary metadata, when the subscription object includes price information; metadata is the fallback for the Checkout session.

**Test-mode verification.** Local verification uses Stripe CLI: `stripe listen --forward-to localhost:3000/webhooks/stripe` for the signing secret, `stripe trigger checkout.session.completed` for replays, and test card `4242 4242 4242 4242`. The `stripe` SDK is mocked in unit tests; no test in `npm test` may call the network.

## Delivery and handoff

| Task | Owner | Status | Verification / dependency |
| --- | --- | --- | --- |
| Stripe config, client, startup test-mode guard | Platform | Done | `BILL-008` unit test + startup exit-1 probe |
| `stripe_events` and `subscriptions` migrations | Platform | Done | Migration re-run |
| Checkout service and controller | Billing | Done | `test/billing.acceptance.test.js` |
| Raw-body route and signature verification | Billing | Done | Forged-signature `400` test |
| Dedupe ledger and retry semantics | Billing | Done | Duplicate + failure-retry tests |
| Three event handlers with idempotent upserts | Billing | Done | Signed fixture tests for all 3 types |
| Manual test-mode Checkout + CLI replay | Verification | Pending (local Stripe CLI/credentials absent) | Automated PROBE 3 & 4 recorded in `EVIDENCE.md` |

Handoff note: the plan-sync tables are shared with tenancy. Billing writes them only through the handlers described here; metering reads them only through the tenant context.

## Decisions and revisions

- 2026-11-14: Dedupe on the Stripe event ID with a pre-dispatch insert, rather than on payload equality, because distinct event IDs can describe the same state and must both be safe.
- 2026-11-14: Unsupported event types return `200 ignored` so Stripe stops retrying; unhandled types are not errors.
- 2026-11-14: Tenants are never created from webhook data; an unresolvable event is ignored and alerted, preventing typo-created customers.
- 2026-11-14: Deletion returns the tenant to `free` immediately with counters preserved, because the brief requires plan/status synchronization and no proration.
- 2026-11-14: Out-of-order handling acknowledged as an open risk (Q9) rather than silently claiming ordering guarantees.
- 2026-12-16: Checkout resolves or creates the Stripe customer without inserting into `subscriptions`, preserving `BILL-002` and `TEN-004` (Free tenant stays `active` until a verified webhook arrives). On `customer.subscription.deleted`, both `subscriptions.plan_code` and `tenants.plan_code` are set to `'free'` (with `status = 'canceled'`) so `COALESCE(s.plan_code, t.plan_code)` immediately reports Free limits per `BILL-011`.
- 2026-12-23: Pinned `STRIPE_API_VERSION = '2023-10-16'` in `src/config/stripe.js` (matching `stripe@14.25.0`'s OpenAPI release version per Stripe's SDK versioning guidance) and replaced the plain mock object in tests with a real `Stripe` SDK instance backed by `MockStripeHttpClient` (`Stripe.HttpClient`) and OpenAPI-shaped fixtures (`test/fixtures/stripe.js`), keeping `npm test` 100% offline while exercising the full Stripe Node SDK request/response/error/webhook stack.
- 2026-12-23: Added loopback-only dev/test `STRIPE_API_HOST`/`STRIPE_API_PORT`/`STRIPE_API_PROTOCOL` support in `src/config/stripe.js` (refused in `NODE_ENV=production` and for non-loopback hosts) plus `scripts/probes/stripe-billing-probe.js` to verify live `node src/server.js` + PostgreSQL PROBE 3 & PROBE 4 flows against a local OpenAPI fixture HTTP server (or official `stripe/stripe-mock`) when a Stripe account cannot be registered regionally.
