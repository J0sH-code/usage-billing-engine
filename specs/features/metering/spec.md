# Metering

**Document status:** Agreed from the capstone brief 2026-11-14.
**Delivery status:** Not started.
**Last updated:** 2026-11-14
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Record billable activity exactly once, even when the customer's HTTP client retries, times out, or fires two copies of the same request concurrently.
The idempotency key and its database constraint are the heart of the capstone and of this feature.

This feature owns `POST /v1/usage`, the usage event record, the idempotency ledger, and the transaction that ties them to a quota reservation.
It does not own pricing rules, counter math, or the read endpoint; it calls those through their services.

## Current implemented behavior

Not implemented. The only route is `GET /health`.

| Observation | Evidence | Limit |
| --- | --- | --- |
| No usage route, event table or idempotency mechanism exists | `src/app.js` | Everything below is agreed pending |

## Agreed pending behavior

- **MET-001 — Key required.** `POST /v1/usage` shall reject a request without a valid `Idempotency-Key` with `400 invalid_idempotency_key`, before any database write.
- **MET-002 — Exactly once.** For one `(tenant_id, idempotency_key)`, at most one `usage_events` row shall ever exist, including under concurrent duplicate requests. Uniqueness shall be enforced by a database constraint, not by a read-then-write check.
- **MET-003 — Replay fidelity.** A repeat with the same key and the same canonical payload shall return the originally stored status and body byte-for-byte, with `Idempotency-Replayed: true`, without re-checking quota, re-pricing, or writing an event. A replay is allowed even if the tenant has since exhausted its quota or changed plan.
- **MET-004 — Key reuse is an error.** A repeat with the same key and a different payload shall return `409 idempotency_key_reuse`, write no event, change no counter, and leave the original stored response intact.
- **MET-005 — Complete event record.** Each event shall record tenant, type, per-category token quantities, canonical billable quantity, `amount_micros`, `pricing_version`, `request_hash`, `period_start` and `created_at`, per [data/model](../../data/model.md).
- **MET-006 — Boundary validation.** Unknown fields, a wrong type, a non-integer or out-of-range quantity, or token fields on an `api_call` shall return `422 validation_failed` with field-level details, and shall write nothing.
- **MET-007 — Atomicity.** Event insert, idempotency ledger insert and counter reservation shall commit or roll back together. A rolled-back attempt (quota rejection, database error) shall leave the key unused so the client may retry.
- **MET-008 — Key scope.** Keys are unique per tenant, not globally; two tenants may use the same literal key without collision.
- **MET-009 — Response content.** A first-use response shall include the event ID, canonical quantity, integer amount, pricing version, period bounds, and current quota standing for both usage types.
- **MET-010 — Canonical hash.** The request hash shall be SHA-256 over canonical JSON of `{ type, quantity, tokens }` with sorted keys. Whitespace, key order and header values must not affect it; a changed quantity must.

## Proposals and open questions

- **Q2 — Key retention.** Core retains keys and response snapshots indefinitely. A retention window (for example 24 hours, matching Stripe's guidance) would require a cleanup job and a documented "expired key may reprocess" risk; not adopted now.
- **Q4 — Batch ingestion.** A future endpoint may accept an array of events with per-item keys. Not agreed; it changes the atomicity and response-shape contract.
- **Proposal (not agreed) — request fingerprinting of headers.** Hashing the tenant or path into the key scope would complicate legitimate retries across endpoints. The key is per tenant and per endpoint in core because there is only one billable endpoint.
- **Proposal (not agreed) — server-generated event timestamps from the client.** `recordedAt` is always server time; accepting a client timestamp would break period assignment and is rejected.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| MET-001 | A request without the header returns `400` and creates no row | Not started | Not run |
| MET-002 | The same request sent twice sequentially and twice concurrently yields exactly one event | Not started | Not run; this is brief PROBE 1 |
| MET-003 | The second response status and body equal the first, plus the replay header | Not started | Not run |
| MET-004 | Same key with `quantity: 2` after `quantity: 1` returns `409`, and the event count stays 1 | Not started | Not run |
| MET-005 | A stored token event shows 2,500 canonical quantity, `amount_micros = 6750`, version `2026-11-v1` | Not started | Not run |
| MET-006 | An unknown field, a string quantity, and a negative token each return `422` with a field path and no counter change | Not started | Not run |
| MET-007 | A quota-rejected attempt leaves the key reusable on a later allowed request | Not started | Not run |
| MET-008 | Two tenants can use the literal key `k-12345678` independently | Not started | Not run |
| MET-009 | A first-use body contains event ID, quota for both types, and `recordedAt` | Not started | Not run |
| MET-010 | Reordered JSON keys and extra whitespace replay; a changed quantity conflicts | Not started | Not run |

## API and backend approach

The full request and response contract is in [api.md](../../api.md#post-v1usage); error codes and money rules are in [contracts](../../coordination/contracts.md). This section records the implementation shape an agent must not improvise.

Transaction sequence, all inside one `BEGIN … COMMIT`:

1. Resolve tenant (middleware) and validate the body (pure validator). Compute canonical quantities, `request_hash`, `period_start` and `amount_micros` before opening the transaction.
2. `INSERT INTO usage_events (…) VALUES (…) ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING id`.
   - **Row returned:** this transaction owns the key. Continue to step 3.
   - **No row:** select the existing event and its `idempotency_keys` row. Compare `request_hash`. Equal → return the stored status/body with the replay header; different → `409`. Roll back the transaction (nothing was written).
3. Reserve quota with a conditional upsert on `tenant_period_usage`; for example:
   `INSERT … ON CONFLICT (tenant_id, period_start) DO UPDATE SET api_calls_used = tenant_period_usage.api_calls_used + EXCLUDED.api_calls_used, updated_at = now() WHERE tenant_period_usage.api_calls_used + EXCLUDED.api_calls_used <= $limit RETURNING api_calls_used`.
   No row returned → roll back and return `429` or `402` per [quota enforcement](../quota-enforcement/spec.md).
4. Insert the `idempotency_keys` row with the response body assembled from the reserved counters and the event.
5. Commit, then return `201` with `Idempotency-Replayed: false` omitted (only present on replay).

Concurrency notes an implementer must respect:

- The unique index makes the second concurrent insert wait, then return no row; the follow-up `SELECT` sees the committed winner under `READ COMMITTED`. Do not use `SERIALIZABLE` as a substitute for the constraint.
- Never do a `SELECT`-then-`INSERT` outside the constraint; it races.
- The response snapshot must be built from values read inside the transaction, not from a later aggregate query, so a replay and a live response cannot disagree.
- A `409` must be produced from the persisted row, not from a cache; restarts must not change the outcome.

Canonical JSON for hashing: `{"type":"ai_tokens","tokens":{"cached_input":800,"input":1200,"output":300,"reasoning":200}}` — keys sorted recursively, no whitespace, integers unquoted.
For `api_call`, hash `{"quantity":1,"type":"api_call"}`; never include timestamps, headers or the tenant ID (the tenant is already part of the uniqueness scope).

Repository responsibilities: `src/repositories/usage.repository.js` owns the claim, lookup, insert and counter SQL. The service owns ordering and error translation. Routes and controllers contain no SQL.

## Delivery and handoff

| Task | Owner | Status | Verification / dependency |
| --- | --- | --- | --- |
| Usage event, idempotency and counter schema | Platform | Pending | Migration applied twice |
| Validator for both payload shapes | Metering | Pending | Unit table of invalid bodies → `422` |
| Claim/replay transaction and service | Metering | Pending | Sequential + concurrent duplicate test |
| Wire route, controller, error mapping | Metering | Pending | API test of full status matrix |
| Pricing call for `amount_micros` | Pricing | Pending | Depends on pinned pricing module |
| Quota reservation call | Metering | Pending | Depends on quota spec |
| Response snapshot and replay header | Metering | Pending | Byte-equality assertion |
| Evidence for MET-002 and PROBE 1 | Verification | Pending | Transcript pasted into `EVIDENCE.md` |

Handoff note: the transaction order (claim → quota → ledger) is a contract, not a preference. Changing it changes `MET-003`, `MET-007` and `QTA-001` and needs an ADR.

## Decisions and revisions

- 2026-11-14: Claim-first ordering chosen over check-then-insert because the unique constraint is the only reliable exactly-once mechanism; quota is reserved after the claim but inside the same transaction, so a failed reservation releases the key.
- 2026-11-14: The stored response is replayed verbatim rather than recomputed, so a replay cannot reflect a later plan or price change (`MET-003`).
- 2026-11-14: `409` chosen over `422` for key reuse to distinguish "your payload disagrees with history" from "your payload is invalid".
