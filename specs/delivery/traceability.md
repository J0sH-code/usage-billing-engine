# Traceability: capstone brief → requirements → evidence

**Status:** Updated 2026-12-23 after `78/78` passing acceptance/unit run on Docker `postgres:16-alpine` and native PostgreSQL 18.4, `docker build` + containerized runtime verification, and live-server Stripe probe (see [`EVIDENCE.md`](../../EVIDENCE.md)). All core requirements and submission pack files are implemented; hosted Stripe Dashboard Checkout UI / authenticated `stripe listen` remain unavailable regionally from the Philippines and explicitly noted.
**Last updated:** 2026-12-23

This table exists so a reviewer — human or agent — can move from a brief promise to the requirement that owns it and the artifact that proves it.
When a row changes state, change it here and in the owning spec in the same edit.

## Brief Section 6 requirements

| Brief requirement | Requirement IDs | Probe / check | Evidence entry | State (2026-12-16) |
| --- | --- | --- | --- | --- |
| A billable action creates exactly one usage event, deduplicated by idempotency key | MET-001…010 | PROBE 1 + concurrency test | `MET-002`, `PROBE-1` | **Verified** (sequential, 6-way concurrent, post-upgrade replay) |
| Proof that double counting cannot happen | MET-002, MET-007, ADR-0002 | Duplicate transcript + row count | `MET-002` | **Verified** |
| Quota is checked before use; over-limit requests are rejected | QTA-001, QTA-002 | PROBE 2 + 6-way 999/1000 race | `PROBE-2` | **Verified** (normal, concurrent 999/1,000 race, and downgraded cross-quota fix all pass) |
| Correct `429` / `402` with an explanatory message | QTA-003…006, ADR-0004 | Boundary + `past_due` + downgrade tests | `QTA-003`, `QTA-004` | **Verified** |
| Monthly usage rolls up into a cost per tenant | USG-001, USG-007, COST-006 | `GET /v1/usage` two-event total | `USG-007` | **Verified** (`BigInt` + `toSafeInteger` sum guard in place) |
| AI token pricing handles cached input, reasoning and output correctly | COST-003, COST-004, COST-007 | PROBE 5 | `PROBE-5` | **Verified** |
| Pricing constants pinned in config, with proof of totals | COST-002, COST-007 | Worked example test | `COST-007` | **Verified** |
| Subscription checkout works end to end in Stripe test mode | BILL-001…005 | PROBE 3 | `PROBE-3` | **Verified (automated)** (mocked Checkout API + real SDK HMAC webhook; live CLI unrun) |
| Webhooks verify signatures, ignore duplicates, update plan/status | BILL-003…007 | PROBE 4 | `PROBE-4` | **Verified (automated)** (real Stripe SDK HMAC on raw body; `BILL-008` startup guard verified) |
| Database includes tenants, plans, subscriptions, usage events; data isolated per tenant | TEN-001…006, PLAT-004 | Schema inspection + isolation test | `TEN-002` | **Verified** |
| README, architecture diagram, setup instructions, required files | PLAT-010 | Clean-machine run + submission pack | `PLAT-010` | **Verified (Docker + native PG)** (`docker build`, `docker compose up -d db`, containerized migrate/seed/app/job, `README.md`, `capstone.yaml`, `EVIDENCE.md`, `BUILDLOG.md`, `.env.example`, `.dockerignore`) |

## Shared track requirements (brief Section 12)

| # | Requirement | Requirement IDs | Verification | State (2026-12-16) |
| --- | --- | --- | --- | --- |
| 1 | Layered architecture: data / logic / HTTP separated | PLAT-001 | Review of imports and SQL placement | **Verified** (`tenant.repository.js` and `usage.controller.js` extracted; routes have no SQL, services have no `req`/`res`) |
| 2 | Validation at the boundary; bad input → clean 4xx, never 500 | PLAT-002, MET-006 | Invalid-body + malformed-JSON + checkout tests | **Verified** (`400`/`422` confirmed across usage and billing endpoints) |
| 3 | At least one background job with retries and failure alert | PLAT-003, USG-004 | Double-run, multi-event & fault-injected failure test | **Verified** (`DISTINCT`, `TEN-006` plan resolution, 3 backoff retries / 4 attempts, structured alert JSON tested) |
| 4 | Real persistence: migrations, right indexes, isolated tenants | PLAT-004, TEN-002 | Migrate-twice (with checksum drift guard) + isolation test | **Verified** |
| 5 | Idempotency where it matters | PLAT-005, MET-002, BILL-004 | PROBE 1 + PROBE 4 | **Verified** (metering unique-constraint ledger + `stripe_events` event-ID dedupe both pass) |
| 6 | Secrets clean: env only, never logged or committed | PLAT-006, BILL-008 | `git grep` + `sk_live_` startup refusal test | **Verified** |
| 7 | Cost tracked per call, attributed, with a budget guard | PLAT-007, COST-005, QTA-001 | Pricing and quota checks | **Verified** |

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
| 1 Design | 1 | **Passed 2026-12-23**: specs committed, `docker build` + `docker compose up -d db` (`postgres:16-alpine`), `.dockerignore`, migrations (with checksum drift check) & seed idempotent, health `up`, `capstone.yaml` present, `npm test` runs cleanly |
| 2 Core billing logic | 2 | **Passed 2026-12-16**: PROBE 1, PROBE 2, 6-way concurrent 999/1,000 race, downgraded cross-quota fix, post-upgrade replay & layering fixes all pass |
| 3 Stripe integration | 3 | **Passed (automated) 2026-12-16**: `BILL-001`…`BILL-012`, `BILL-008` startup refusal, real SDK raw-body HMAC verification, PROBE 3 & PROBE 4 pass in `test/billing.acceptance.test.js`; live Stripe CLI unrun locally |
| 4 Cost and finalization | 4 | **Passed (automated) 2026-12-16**: PROBE 5 passes on live server; `close-periods.js` fixed & fault-tested; `69/69` tests pass; all 5 required submission files present |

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
| `README.md` | [overview](../overview.md), Phase 4 tasks | Present & reconciled 2026-12-16 (architecture, setup, Stripe endpoints, boundary rule, honest limitations) |
| `capstone.yaml` | [delivery plan](plan.md#artifact-checklist-for-submission) | Present (created 2026-12-16 with `run`, `migrate`, `seed`, `test`, `base_url`, and probe endpoints) |
| `EVIDENCE.md` | [capture-evidence](../skills/capture-evidence.md) | Present & updated 2026-12-16 (`69/69` full, `34/35` unit-only, all requirements & probes, explicit Not Verified list) |
| `BUILDLOG.md` | [delivery plan](plan.md#artifact-checklist-for-submission) | Present (created 2026-12-16 with honest AI-usage & bug-fix log) |
| `.env.example` | PLAT-006 | Present; complete placeholders for database, Stripe and app origin |

## Maintenance rule

A requirement without a row here is untracked; add it.
A row claiming a state the owning spec does not support is a defect; fix the row, not the spec's honesty.
