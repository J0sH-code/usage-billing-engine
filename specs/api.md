# API

**Status:** All five routes (`GET /health`, `POST /v1/usage`, `GET /v1/usage`, `POST /v1/billing/checkout`, `POST /webhooks/stripe`) implemented and verified 2026-12-16 (`69/69` tests passing).
**Last updated:** 2026-12-16

Base URL locally: `http://localhost:3000`. JSON in, JSON out, `Content-Type: application/json`.
All money fields are integer micro-dollars; all token quantities are non-negative integers; timestamps are ISO 8601 UTC.
Shared headers, error codes, money rules and boundary semantics live in [contracts](coordination/contracts.md); this file does not restate them.

## Implemented

### `GET /health`

No tenant header. Returns `200` when the database answers, `503` with `status: "degraded"` when it does not, and `database: "not_configured"` when `DATABASE_URL` is absent.

```json
{ "status": "ok", "service": "usage-billing-engine", "database": "up", "timestamp": "2026-11-14T00:00:00.000Z" }
```

Behavior is unchanged by this spec set.

## Routes and ownership

All four `/v1` and `/webhooks` routes below are implemented and covered by `test/acceptance.test.js` and `test/billing.acceptance.test.js` (see [`EVIDENCE.md`](../EVIDENCE.md)).

| Method | Path | Purpose | Owner |
| --- | --- | --- | --- |
| `POST` | `/v1/usage` | Record one billable action after quota check | [Metering](features/metering/spec.md) |
| `GET` | `/v1/usage` | Current-period usage, limits and cost | [Usage reporting](features/usage-reporting/spec.md) |
| `POST` | `/v1/billing/checkout` | Create a Stripe Checkout session (test mode) | [Stripe billing](features/stripe-billing/spec.md) |
| `POST` | `/webhooks/stripe` | Receive and verify Stripe events | [Stripe billing](features/stripe-billing/spec.md) |

No other endpoint is authorized. Tenant administration, plan administration, historical usage and invoice routes are deliberately absent.

### `POST /v1/usage`

The single dummy billable endpoint. It checks quota, records one usage event, prices it, and returns the tenant's current standing.

**Headers:** `X-Tenant-Id` (required), `Idempotency-Key` (required), `Content-Type: application/json`.

For an API call:

```json
{ "type": "api_call", "quantity": 1 }
```

For AI tokens (all four categories required; use `0` for an absent category):

```json
{ "type": "ai_tokens", "tokens": { "input": 1200, "cached_input": 800, "output": 300, "reasoning": 200 } }
```

Validation rules:

- `type` is exactly `api_call` or `ai_tokens`; anything else is `422`.
- `api_call` requires `quantity` as an integer in `1..1000`; `tokens` must be absent.
- `ai_tokens` requires all four token integers in `0..100_000_000`, at least one non-zero, and no `quantity`.
- Unknown top-level fields are rejected (`422`) so a typo cannot silently price as zero.

**`201 Created`** (first use):

```json
{
  "usageEventId": "0f5f0b0e-6a1f-4a2e-9f7e-3f2b1c9d8e10",
  "tenantId": "3b1c0d2e-8f4a-4c5b-9a6d-1e2f3a4b5c6d",
  "type": "ai_tokens",
  "quantity": 2500,
  "amountMicros": 6750,
  "currency": "USD",
  "pricingVersion": "2026-11-v1",
  "periodStart": "2026-11-01",
  "periodEnd": "2026-12-01",
  "quota": {
    "apiCalls":  { "used": 0,    "limit": 1000, "remaining": 1000 },
    "tokens":    { "used": 2500, "limit": 100000, "remaining": 97500 }
  },
  "recordedAt": "2026-11-14T10:00:00.000Z"
}
```

`quantity` is the canonical billable quantity from [contracts](coordination/contracts.md) (2,500 for the token example above).
`quota` reflects all three effects of the request: the counter after insertion, the current plan's limits, and the remainder.

**Replay** of the same key and payload returns the stored status (`201`) and the stored body byte-for-byte, plus `Idempotency-Replayed: true`.
The body is intentionally not recomputed: a later plan change or price change must not alter a replayed response.

**Failures**

| Status | `code` | When |
| --- | --- | --- |
| 400 | `malformed_json`, `tenant_required`, `invalid_idempotency_key` | Boundary problems |
| 404 | `unknown_tenant` | Tenant header does not exist |
| 409 | `idempotency_key_reuse` | Same key, different payload |
| 422 | `validation_failed` | Body shape, type or bounds |
| 402 | `payment_required` | Subscription inactive |
| 429 | `quota_exceeded` | Active plan allowance exhausted |

`429` and `402` bodies include the blocking quota in `details` (`quotaType`, `used`, `limit`, `requested`, `remaining`, `resetsAt`) and `429` sets `Retry-After`.
A rejected request writes no usage event, consumes no key, and does not change counters.

### `GET /v1/usage`

**Headers:** `X-Tenant-Id`. Read-only, no side effects, no query parameters in core.

```json
{
  "tenantId": "3b1c0d2e-8f4a-4c5b-9a6d-1e2f3a4b5c6d",
  "plan": { "code": "free", "name": "Free" },
  "subscription": { "status": "active", "cancelAtPeriodEnd": false, "currentPeriodEnd": null },
  "period": { "start": "2026-11-01", "end": "2026-12-01", "resetsAt": "2026-12-01T00:00:00.000Z" },
  "usage": {
    "apiCalls": { "used": 12, "limit": 1000, "remaining": 988, "amountMicros": 2400 },
    "tokens":   { "used": 2500, "limit": 100000, "remaining": 97500, "amountMicros": 6750 }
  },
  "totalAmountMicros": 9150,
  "currency": "USD",
  "pricingVersion": "2026-11-v1",
  "asOf": "2026-11-14T10:00:01.000Z"
}
```

- `remaining` is never negative; it reports `0` once the limit is reached.
- `amountMicros` per type is the sum of stored event amounts of that type in the period; `totalAmountMicros` is the sum of both.
- `subscription.currentPeriodEnd` is `null` for `free` tenants with no Stripe subscription.
- `pricingVersion` is the version applied to new events now; historical events keep their own version and are never re-priced.
- History beyond the current period is out of scope (`USG-006`).

Failures: `400 tenant_required`, `404 unknown_tenant`, `500 internal_error`.

### `POST /v1/billing/checkout`

**Headers:** `X-Tenant-Id`. Creates a Stripe Checkout session in test mode for a paid plan.

```json
{ "planCode": "pro", "successUrl": "http://localhost:3000/billing/success", "cancelUrl": "http://localhost:3000/billing/cancel" }
```

`200`:

```json
{ "sessionId": "cs_test_a1…", "checkoutUrl": "https://checkout.stripe.com/c/pay/cs_test_a1…", "expiresAt": "2026-11-14T11:00:00.000Z" }
```

- `planCode` must be a catalogue plan with a Stripe price; `free` returns `422` (`details.issue: "not_purchasable"`).
- Redirect URLs must be absolute `http(s)`; outside production they must point at loopback (`localhost`, `127.0.0.1`, `[::1]`), otherwise `400 invalid_redirect_url`.
- The session carries `client_reference_id` and `metadata.tenant_id`, plus `metadata.plan_code`, and uses the tenant's existing Stripe customer or creates one.
- Creating a session never changes plan or subscription state. Only the webhook does.
- Missing Stripe configuration returns `503` with `code: "billing_not_configured"`; it must not fabricate a session.

Failures: `400 tenant_required`/`invalid_redirect_url`, `404 unknown_tenant`/`unknown_plan`, `422 validation_failed`, `503 billing_not_configured`, `500 internal_error`.

### `POST /webhooks/stripe`

No tenant header. Requires `Stripe-Signature` and the **raw** body; this route is mounted with `express.raw({ type: "application/json" })` before the JSON parser.

Responses:

| Status | Body | When |
| --- | --- | --- |
| 200 | `{"received":true,"duplicate":false}` | Event processed now |
| 200 | `{"received":true,"duplicate":true}` | Event ID already processed |
| 200 | `{"received":true,"ignored":true,"reason":"unsupported_event"}` | Verified but not handled |
| 200 | `{"received":true,"ignored":true,"reason":"unknown_tenant"}` | Verified, tenant metadata unresolvable; logged as an alert |
| 400 | error envelope, `invalid_signature` | Missing/bad signature or unparseable payload; nothing written |
| 500 | error envelope, `internal_error` | Handler failed; event remains unprocessed for Stripe retry |

Handled types: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`.
Processing rules and state transitions are owned by [stripe-billing](features/stripe-billing/spec.md).

## Contract change procedure

1. Add or amend the requirement ID in the owning feature spec.
2. Update this file and [data/model.md](data/model.md) in the same change.
3. If a shared value changes (money unit, header, status meaning, pricing constant), update [contracts](coordination/contracts.md) and add an ADR.
4. Update affected agent cards and the traceability table.
5. Existing stored responses and events are immutable: never migrate history to a new shape without an explicit decision.
