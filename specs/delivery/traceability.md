# Traceability: capstone brief → requirements → evidence

**Status:** Rebuilt 2026-11-22 from the acceptance run. Core metering, quota, pricing, reporting and tenancy are verified; Stripe billing and the remaining submission artifacts are not started. Evidence lives in [`EVIDENCE.md`](../../EVIDENCE.md).
**Last updated:** 2026-11-22

This table exists so a reviewer — human or agent — can move from a brief promise to the requirement that owns it and the artifact that proves it.
When a row changes state, change it here and in the owning spec in the same edit.

## Brief Section 6 requirements

| Brief requirement | Requirement IDs | Probe / check | Evidence entry |
| --- | --- | --- | --- |
| A billable action creates exactly one usage event, deduplicated by idempotency key | MET-001…010 | PROBE 1 + concurrency test | `MET-002`, `PROBE-1` |
| Proof that double counting cannot happen | MET-002, MET-007, ADR-0002 | Duplicate transcript + row count | `MET-002` |
| Quota is checked before use; over-limit requests are rejected | QTA-001, QTA-002 | PROBE 2 | `PROBE-2` |
| Correct `429` / `402` with an explanatory message | QTA-003…006, ADR-0004 | Boundary + `past_due` transcript | `QTA-003`, `QTA-004` |
| Monthly usage rolls up into a cost per tenant | USG-001, USG-007, COST-006 | `GET /v1/usage` two-event total | `USG-007` |
| AI token pricing handles cached input, reasoning and output correctly | COST-003, COST-004, COST-007 | PROBE 5 | `PROBE-5` |
| Pricing constants pinned in config, with proof of totals | COST-002, COST-007 | Worked example test | `COST-007` |
| Subscription checkout works end to end in Stripe test mode | BILL-001…005 | PROBE 3 | `PROBE-3` |
| Webhooks verify signatures, ignore duplicates, update plan/status | BILL-003…007 | PROBE 4 | `PROBE-4` |
| Database includes tenants, plans, subscriptions, usage events; data isolated per tenant | TEN-001…006, PLAT-004 | Schema inspection + isolation test | `TEN-002` |
| README, architecture diagram, setup instructions, required files | PLAT-010 | Clean-machine run | `PLAT-010` |

## Shared track requirements (brief Section 12)

| # | Requirement | Requirement IDs | Verification |
| --- | --- | --- | --- |
| 1 | Layered architecture: data / logic / HTTP separated | PLAT-001 | Review of imports and SQL placement |
| 2 | Validation at the boundary; bad input → clean 4xx, never 500 | PLAT-002, MET-006 | Invalid-body table test |
| 3 | At least one background job with retries and failure alert | PLAT-003, USG-004 | Double-run and injected-failure test |
| 4 | Real persistence: migrations, right indexes, isolated tenants | PLAT-004, TEN-002 | Migrate-twice + isolation test |
| 5 | Idempotency where it matters | PLAT-005, MET-002 | PROBE 1 |
| 6 | Secrets clean: env only, never logged or committed | PLAT-006 | `git grep` + log review |
| 7 | Cost tracked per call, attributed, with a budget guard | PLAT-007, COST-005, QTA-001 | Pricing and quota checks |

## Brief acceptance probes

| Probe | Behavior | Requirement IDs | Owner |
| --- | --- | --- | --- |
| PROBE 1 | Same request twice, one key → one event, mirrored response | MET-002, MET-003, MET-007 | Metering |
| PROBE 2 | Exact quota boundary → documented behavior; next request `429`/`402` with a clear message | QTA-002, QTA-003, QTA-006 | Metering |
| PROBE 3 | Test Checkout → webhook flips Free → Pro; usage shows new limits | BILL-001, BILL-004, BILL-005 | Billing |
| PROBE 4 | Forged signature → `400` and no change; replay → processed once | BILL-003, BILL-004, BILL-007 | Billing |
| PROBE 5 | Pinned token rules produce exact totals; `GET /v1/usage` matches | COST-003, COST-004, COST-007, USG-007 | Pricing |

## Brief phase gates

| Brief phase | Spec phase | Gate evidence |
| --- | --- | --- |
| 1 Design | 1 | Passed 2026-11-22: specs committed; migrations apply twice; seed is idempotent; health is `up`; `npm test` runs |
| 2 Core billing logic | 2 | Passed 2026-11-22: PROBE 1 and PROBE 2 transcripts in `EVIDENCE.md`; `npm test` 50/50 |
| 3 Stripe integration | 3 | Not started: PROBE 3 and PROBE 4 blocked, no billing code |
| 4 Cost and finalization | 4 | Partial 2026-11-22: PROBE 5 passes and totals match; README and evidence complete; Stripe-dependent items and `capstone.yaml`/`BUILDLOG.md` outstanding |

## Scope guardrails from the brief

| Brief statement | Where enforced |
| --- | --- |
| Two plans, two usage types, one dummy billable endpoint | [overview](../overview.md#plans-and-published-numbers), [api](../api.md) |
| No invoicing, proration or overage in core | [overview non-goals](../overview.md#explicit-non-goals) |
| AI tokens are simulated; no model call needed | [metering request shape](../api.md#post-v1usage) |
| Stripe test mode only | [constitution](../constitution.md), BILL-008 |
| Money as integers, never floats | COST-001, ADR-0001 |
| Secrets in `.env`, never committed | PLAT-006, [platform card](../agents/platform-engineer.md) |
| Stripe CLI for local webhooks | [billing spec](../features/stripe-billing/spec.md#api-and-backend-approach) |
| One dedicated public repository | Operational rule; not enforced by code |

## Required submission files

| File | Owning spec | State |
| --- | --- | --- |
| `README.md` | [overview](../overview.md), Phase 4 tasks | Rewritten 2026-11-22 with architecture, setup, boundary rule and limitations |
| `capstone.yaml` | [delivery plan](plan.md#artifact-checklist-for-submission) | Missing |
| `EVIDENCE.md` | [capture-evidence](../skills/capture-evidence.md) | Present 2026-11-22; one entry per requirement, with unverified areas named |
| `BUILDLOG.md` | [delivery plan](plan.md#artifact-checklist-for-submission) | Missing |
| `.env.example` | PLAT-006 | Complete placeholders for database, Stripe and app origin |

## Maintenance rule

A requirement without a row here is untracked; add it.
A row claiming a state the owning spec does not support is a defect; fix the row, not the spec's honesty.
