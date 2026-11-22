# Metering

**Document status:** Agreed from the capstone brief 2026-11-14; implementation reconciled 2026-11-22.
**Delivery status:** Done.
**Last updated:** 2026-11-22
**Owner / reviewer:** Unassigned / unassigned.

## Purpose and scope

Record billable activity exactly once, even when the customer's HTTP client retries, times out, or fires two copies of the same request concurrently.
The idempotency key and its database constraint are the heart of the capstone and of this feature.

This feature owns `POST /v1/usage`, the usage event record, the idempotency ledger, and the transaction that ties them to a quota reservation.
It does not own pricing rules, counter math, or the read endpoint; it calls those through their services.

## Current implemented behavior

Implemented in `src/services/metering.js` and `src/repositories/usage.repository.js`.
One database transaction performs: claim by unique constraint → entitlement check → conditional counter reservation → stored response insert → commit.
Rejections roll back, so the key stays unused and the client may retry.

| Observation | Evidence |
| --- | --- |
| Claim, quota and ledger commit together | `test/acceptance.test.js`, MET-001 … MET-010 cases |
| Replays return the stored bytes with `Idempotency-Replayed: true` | Sequential and 6-way concurrent duplicate tests |
| Request hash ignores key order and whitespace | MET-010 test |

## Implemented behavior

- **MET-001 — Key required.** A request without a valid `Idempotency-Key` is rejected with `400 invalid_idempotency_key` before any database write.
- **MET-002 — Exactly once.** One `(tenant_id, idempotency_key)` yields at most one `usage_events` row, enforced by `UNIQUE (tenant_id, idempotency_key)` through `INSERT … ON CONFLICT DO NOTHING`.
- **MET-003 — Replay fidelity.** A repeat with the same key and canonical payload returns the stored status and body byte-for-byte with `Idempotency-Replayed: true`, without re-checking quota or re-pricing.
- **MET-004 — Key reuse is an error.** A different payload under a used key returns `409 idempotency_key_reuse`, writes no event and changes no counter.
- **MET-005 — Complete event record.** Tenant, type, per-category token quantities, canonical quantity, `amount_micros`, `pricing_version`, `request_hash`, `period_start` and `created_at` are stored.
- **MET-006 — Boundary validation.** Unknown fields, wrong types, non-integers, out-of-range quantities and token fields on an `api_call` return `422 validation_failed` with field details and write nothing.
- **MET-007 — Atomicity.** Event, ledger and counter commit or roll back together; a rejected attempt leaves the key reusable.
- **MET-008 — Key scope.** Keys are unique per tenant, not globally.
- **MET-009 — Response content.** First use returns the event ID, canonical quantity, integer amount, pricing version, period bounds and quota standing for both types.
- **MET-010 — Canonical hash.** SHA-256 over canonical JSON of `{type, quantity, tokens}` with recursively sorted keys.

## Proposals and open questions

- **Q2 — Key retention.** Keys and stored responses are retained indefinitely; a retention window would need a cleanup job. Not adopted.
- **Q4 — Batch ingestion.** A future array endpoint would change atomicity and response shape. Not agreed.
- **Proposal (not agreed) — header fingerprinting.** Not adopted; the key is scoped per tenant and endpoint.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| MET-001 | No header → `400`, no row | Verified | `test/acceptance.test.js` "missing Idempotency-Key"; `test/validator.test.js` |
| MET-002 | Same request twice sequentially and concurrently → one event | Verified | Sequential, reordered and 6-way concurrent tests |
| MET-003 | Second status/body equal the first, plus replay header | Verified | Raw response text equality (422 bytes) |
| MET-004 | Same key with different quantity → `409`, one event | Verified | Reuse test; event count stays 1 |
| MET-005 | Token event shows 2,500 quantity, `amount_micros = 6750`, version `2026-11-v1` | Verified | Token example test |
| MET-006 | Unknown field, string quantity, negative token → `422`, no counter change | Verified | Invalid-body test |
| MET-007 | Quota-rejected attempt leaves the key reusable | Verified | Reject at 1,000, upgrade, retry same key → `201` |
| MET-008 | Two tenants use `k-12345678` independently | Verified | Same-key, two-tenant test |
| MET-009 | First-use body contains event ID, both quotas, `recordedAt` | Verified | Token example test |
| MET-010 | Reordered JSON replays; changed quantity conflicts | Verified | Reordered-key test + `409` |

## API and backend approach

Contract: [api.md](../../api.md#post-v1usage). Implementation shape:

1. Compute canonical payload hash, plan-independent quantities and `amount_micros` before the transaction.
2. `INSERT INTO usage_events … ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING …`. No row → read the persisted event and its ledger row: equal hash replays the stored body, different hash is `409`. Both paths roll back.
3. Re-read plan limits and subscription status inside the transaction, then reserve with a conditional upsert on `tenant_period_usage`.
4. Insert `idempotency_keys` with the assembled response, commit, return `201`.

The response is serialized with `src/lib/stable-json.js` in both paths so a replay is byte-identical despite `jsonb` key normalization.

Repository responsibilities: `src/repositories/usage.repository.js` owns the claim, lookup, reservation, ledger and aggregate SQL. Routes and controllers contain no SQL.

## Delivery and handoff

| Task | Owner | Status | Verification |
| --- | --- | --- | --- |
| Usage event, idempotency and counter schema | Platform | Done | Migration applied twice |
| Validator for both payload shapes | Metering | Done | Invalid-body table |
| Claim/replay transaction and service | Metering | Done | Sequential + concurrent duplicate |
| Route, controller, error mapping | Metering | Done | Full status matrix |
| Pricing call for `amount_micros` | Pricing | Done | Worked example |
| Quota reservation call | Metering | Done | Boundary test |
| Response snapshot and replay header | Metering | Done | Byte equality |
| Evidence for MET-002 and PROBE 1 | Verification | Done | `EVIDENCE.md` |

## Decisions and revisions

- 2026-11-14: Claim-first ordering chosen over check-then-insert; quota is reserved after the claim inside the same transaction so a failed reservation releases the key.
- 2026-11-14: The stored response is replayed verbatim rather than recomputed.
- 2026-11-14: `409` chosen over `422` for key reuse.
- 2026-11-22: Responses are serialized with sorted keys so `jsonb` normalization cannot break byte-identical replay.
- 2026-11-22: Added migration `202611220005` to relax the `api_calls > 0` column check that contradicted the agreed `ai_tokens` shape; the type/quantity consistency check remains.
