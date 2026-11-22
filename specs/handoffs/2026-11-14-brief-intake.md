# Handoff: capstone brief → implementation agents

**Date:** 2026-11-14
**Scope:** Entire capstone; dispatch to Phase 1
**State:** Specifications complete; implementation not started

## Why this handoff exists

The repository contained only an Express health scaffold and a PDF brief. The brief's requirements are now a living specification set under `specs/`, with feature specs, shared contracts, decisions, agent cards, skills and a delivery plan.
The next agent should start Phase 1 without re-reading the PDF or asking what the system is supposed to do.

## Load these first

1. [AGENTS.md](../../AGENTS.md)
2. [specs/README.md](../README.md)
3. [overview](../overview.md), [constitution](../constitution.md), [architecture](../architecture.md)
4. [contracts](../coordination/contracts.md), [api](../api.md), [data model](../data/model.md)
5. [delivery plan](../delivery/plan.md)
6. Your role card in [agents](../agents/README.md) and the matching skill

## What is true now

- `GET /health` is implemented over Express with a `pg` pool and reports `503`/`degraded` when the database is unreachable.
- `src/` has `config`, `controllers`, `middleware`, `repositories`, `routes`, `services`, `validators` directories; only `config`, `controllers` and `routes` contain files.
- `package.json` has `express`, `pg`, `dotenv`, and `start`/`dev` scripts; there is no `test` script and no `stripe` dependency.
- `Dockerfile` exists but runs `node server.js` from `/src`, while the real entrypoint is `src/server.js`.
- `.env.example` begins with a `[TEMPLATE]` line and lists only `NODE_ENV`, `PORT`, `DATABASE_URL`.
- `.gitignore` ignores `.env` and `.env.*` except `.env.example`.
- The repository is on its initial commit plus Dockerfile revisions; the working tree has a case-only modification to the Dockerfile path.

## What is not true yet

- No schema, migrations, seed, or migration runner.
- No tenant, plan, usage, quota, pricing, billing or reporting code.
- No automated test of any kind.
- No Stripe configuration, SDK, Checkout, or webhook.
- No `EVIDENCE.md`, `capstone.yaml`, or `BUILDLOG.md`.
- The README describes the scaffold and a next-order suggestion that the delivery plan supersedes.

## Decisions taken

These are provisional where the brief left a value open; they are recorded so parallel work cannot diverge.

| Decision | Where | Reversible? |
| --- | --- | --- |
| Money in integer micro-dollars, rates per 1,000 calls / 1,000,000 tokens, half-up BigInt | [ADR-0001](../decisions/0001-integer-money-micro-dollars.md) | Yes, before any event is stored |
| Exactly-once via unique `(tenant_id, idempotency_key)` claim plus stored response | [ADR-0002](../decisions/0002-idempotency-key-ledger.md) | No, without a data migration |
| Webhooks verify raw body; dedupe by Stripe event ID before dispatch | [ADR-0003](../decisions/0003-stripe-webhook-raw-body-and-dedupe.md) | No |
| Inclusive quota boundary; `429` for spent allowance, `402` for entitlement | [ADR-0004](../decisions/0004-quota-boundary-and-status-codes.md) | Yes, contract change |
| Pro plan: 50,000 calls, 5,000,000 tokens, $49.00 | [overview](../overview.md#plans-and-published-numbers) | Yes, before launch |
| Token quota consumes all four categories | [contracts](../coordination/contracts.md#money-and-quantities) | Yes |
| Core tenancy via trusted `X-Tenant-Id`, no auth | [constitution](../constitution.md) | Yes, as a new feature |
| `POST /v1/usage` is the single billable endpoint | [api](../api.md) | Yes, contract change |

## Open questions

| Q | Question | Provisional default in force |
| --- | --- | --- |
| Q1 | Authentication model | Trusted `X-Tenant-Id`; explicitly a limitation |
| Q2 | Idempotency key retention | Indefinite; no cleanup job |
| Q3 | Third plan | Two plans only |
| Q4 | Batch ingestion | Not supported |
| Q5 | `402` vs `429` at a Free limit | `429`; rationale in ADR-0004 |
| Q6 | 80%/100% alerts | Not implemented |
| Q7 | Rates in a database table | Constants in code |
| Q8 | Currency/tax | USD, no tax |
| Q9 | Out-of-order webhooks | Accepted risk; handlers last-write-wins |
| Q10 | Customer billing portal | Not implemented |
| Q11 | Proration | Out of scope |
| Q12 | Historical usage API | Out of scope; snapshots only |
| Q13 | Projected month-end cost | Out of scope |
| Q14 | Snapshot retention | Indefinite |

## Next actions

1. Platform engineer: fix the container entrypoint and add `npm test`, `npm run migrate`, `npm run seed`, `docker-compose.yml`.
2. Platform engineer: implement the four migrations and the runner per [data model](../data/model.md#migration-plan); verify migrate-twice.
3. Platform engineer: add request-id, tenant-context and error-envelope middleware, the period helper and the entitlement helper.
4. Platform engineer: seed plans and both demo tenants; verify seed-twice.
5. Platform engineer: add the test harness and smoke test; capture Phase 1 evidence.
6. Orchestrator: review Gate 1 and dispatch Metering and Pricing in parallel.

## Do not

- Do not treat the brief's PDF as authoritative over these specs; where they differ, the specs record the deliberate choice and its rationale.
- Do not edit an applied migration.
- Do not add authentication, invoices, overage, alerts, or a frontend as part of Phase 1.
- Do not replace PostgreSQL with SQLite; the schema uses PostgreSQL-specific types and constraints.
- Do not commit `.env`, a key, or a signing secret, including test-mode values.
- Do not start billing work before the tenant and subscription tables exist.
- Do not describe any behavior as working until it has an evidence entry.

## Handoff contract

```text
Role: orchestrator → platform-engineer
Requirement IDs: PLAT-001…010 (foundation), TEN-001, TEN-007, USG-004 (wiring only)
State: not started
Changed: specs/ (created)
Verified: not applicable; no implementation
Not verified: every behavior in the specs
Blocked by: nothing; Docker/PostgreSQL must be available locally
Next: fix the entrypoint, add migration runner and schema, then capture Gate 1 evidence
```
