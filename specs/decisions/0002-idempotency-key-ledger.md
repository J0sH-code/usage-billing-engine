# 0002. Idempotency as a database claim with a stored response

**Status:** Accepted.
**Date:** 2026-11-14
**Deciders:** specification baseline
**Affects:** MET-001…010, QTA-001, [metering](../features/metering/spec.md), [data model](../data/model.md)

## Context

A customer's HTTP client may retry after a timeout while the first request is still committing.
Two requests arrive concurrently with the same `Idempotency-Key`; both must not create an event, and both should return the same answer.
Application-level "check if exists, then insert" cannot provide this: the check and insert are not atomic, and a process restart loses any in-memory guard.
The brief calls this the heart of the capstone and requires that double counting be impossible, not merely unlikely.

## Decision

The database enforces uniqueness on `usage_events (tenant_id, idempotency_key)`.
The metering transaction claims the key with `INSERT … ON CONFLICT DO NOTHING RETURNING id` as its first write.
If a row is returned, the transaction proceeds to quota reservation and then stores the response in `idempotency_keys`.
If no row is returned, the request is a replay or a conflict: read the existing event and its stored response, compare the SHA-256 request hash, and return the stored status/body verbatim or `409`.
Everything commits or rolls back together, so a quota rejection releases the key for a legitimate retry.

## Consequences

- Exactly-once is a database guarantee that survives restarts and concurrent processes.
- The second concurrent request blocks on the index until the first commits, then observes its result; no retry loop is needed in the application.
- Responses are stored (`jsonb`), so replay is byte-identical and immune to later price or plan changes.
- Storage grows with each key; retention is undefined (Q2) and accepted for the capstone.
- A response body containing tenant data now lives in the database; it must never be logged.
- The request hash must be canonical; a client that reorders JSON keys still replays, while a changed quantity conflicts.

## Alternatives considered

- **Pre-check then insert.** Rejected: races.
- **Advisory lock per tenant.** Rejected: serializes unrelated requests and still needs a persisted result.
- **Unique key only, recompute the response.** Rejected: a later plan change would make replay disagree with the original answer.
- **Idempotency handled at the HTTP gateway.** Rejected: out of scope and not durable in this deployment.
- **`SERIALIZABLE` isolation instead of a unique constraint.** Rejected: adds retry complexity and does not by itself define replay semantics.

## Verification

- Concurrent duplicate test asserts one row and identical bodies.
- Same key with a changed payload returns `409` and leaves the count at one.
- A quota-rejected attempt can be retried successfully with the same key once allowance exists.
