# Implement an idempotent endpoint

**Use when:** a write endpoint must be safe when the same request is retried or arrives twice concurrently.
**Owner role:** Metering engineer.
**Requirement IDs it serves:** MET-001…010, QTA-001.

## Inputs

- The endpoint's contract in [api.md](../api.md), including headers and every failure code.
- The unique constraint that will enforce scope, defined in [data/model](../data/model.md).
- The side effects to perform and the response to store.

## Preconditions

- The table and unique constraint are migrated.
- You know the exact canonical payload used for hashing.
- The transaction helper exists and can be rolled back on an error path.

## Procedure

1. Validate headers and body **before** the transaction. Return `400`/`404`/`422` and write nothing.
2. Compute everything deterministic outside the transaction: canonical quantities, request hash, period, amount.
3. Open one transaction.
4. Claim the key with `INSERT … ON CONFLICT (<scope columns>) DO NOTHING RETURNING id`.
5. If no row is returned:
   - read the existing row and its stored response;
   - if the hash matches, roll back and return the stored status and body verbatim with the replay header;
   - if it differs, roll back and return `409`.
6. If a row is returned, perform the remaining side effects in this order: quota reservation, response snapshot write.
7. On any failure, roll back the entire transaction so the key is released and no counter moved.
8. Build the response body from values read inside the transaction; never from a later aggregate.
9. Commit once, after all writes.
10. Test: sequential duplicate, concurrent duplicate, changed payload, failed side effect then retry, and a replay after the underlying state changed.

## Output artifacts

- Service + repository code with one explicit transaction boundary.
- A stored response record.
- Tests proving exactly one row and identical replay bodies.

## Checklist

- [ ] Uniqueness is a database constraint, not a pre-check.
- [ ] No `SELECT` before the claim inside the transaction.
- [ ] Replay does not recheck quota or re-price.
- [ ] Replay body is byte-identical; only headers differ.
- [ ] Conflict leaves the original intact.
- [ ] Rollback releases the key.
- [ ] Concurrent test exists and passes repeatedly (run it at least 20 times locally).
- [ ] Evidence entry with both responses.

## Failure modes and anti-patterns

- **Check-then-insert.** Races under concurrency and across processes.
- **In-memory key cache.** Lost on restart; not shared across instances.
- **Marking the key done before the side effect.** A crash produces a 500 with no event and no retry.
- **Recomputing the response on replay.** Later plan or price changes make retries inconsistent.
- **Returning 200 on conflict.** Hides a client bug and can mask a double charge.
- **Catching a unique violation and continuing.** The violation means another writer won; read its result.

## Handoff

Report the scope columns, the transaction order, the response storage, and the concurrency test result (iterations, failures).
The next agent must be able to review correctness without re-reading the SQL.
