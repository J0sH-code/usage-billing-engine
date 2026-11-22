# 0004. Inclusive quota boundary, 429 vs 402

**Status:** Accepted.
**Date:** 2026-11-14
**Deciders:** specification baseline
**Affects:** QTA-001…009, TEN-005, [quota enforcement](../features/quota-enforcement/spec.md), [api](../api.md)

## Context

The brief asks what happens at 999 of 1,000 calls and at exactly 1,000, and requires honest, explainable `429`/`402` responses.
It leaves two things open: whether the boundary request is allowed, and which code a Free tenant sees when its allowance is spent.
Without a decision, implementations disagree at the most-tested point in the evaluation.

## Decision

- A request is allowed iff `used + requested <= limit`; the request that brings usage exactly to the limit succeeds, and the next is rejected. Requests larger than the remainder are rejected whole, never partially consumed.
- `429 quota_exceeded` means an entitled plan's allowance is exhausted; it carries `Retry-After` and `resetsAt`.
- `402 payment_required` means the subscription is not entitlement-bearing (`past_due`, `unpaid`, `canceled`, `paused`, `incomplete_expired`); it is evaluated before quota math and carries no `Retry-After`.
- A `free` tenant is always entitled, so it sees `429`, never `402`, at its limit.
- Enforcement is a conditional `UPDATE` inside the metering transaction, not a read-then-write check.

## Consequences

- Two concurrent requests at 999/1,000 cannot both succeed.
- Clients can distinguish "wait until the period resets or upgrade" (`429`) from "fix payment" (`402`) without parsing prose.
- The published README must state the boundary rule and both codes, because the evaluator probes them.
- A downgrade below current usage blocks the tenant until the next period, since counters are not reduced.
- The brief's "429/402" is satisfied, but a reviewer expecting `402` on a Free limit will see `429`; the rationale must be visible in the README.

## Alternatives considered

- **Strict boundary (`used + requested < limit`).** Rejected: it leaves the last unit of allowance unusable and is harder to explain.
- **`402` for Free upgrades.** Rejected as the primary signal: no payment is failing, and `429` tells the client the truth about the allowance. The message still points at upgrading.
- **Partial fulfillment up to the limit.** Rejected: the response becomes ambiguous about what was recorded and charged.
- **`SELECT` then `UPDATE` without a predicate.** Rejected: races under concurrency.

## Verification

- Boundary test: 999 used + 1 returns `201`; 1,000 used + 1 returns `429`.
- An oversized token request returns `429` with `requested` larger than `remaining`, and counters unchanged.
- `past_due` returns `402` while allowance remains.
- Concurrent pair at 999/1,000 yields exactly one success.
