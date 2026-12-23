# Usage Metering & Billing Engine — specification system

**Status:** All six core features implemented and verified 2026-12-23 (`78/78` `node:test` checks passing against Docker `postgres:16-alpine` and native PostgreSQL 18.4; `docker build` + containerized runtime + live-server Stripe probe verified; submission pack files `README.md`, `capstone.yaml`, `EVIDENCE.md`, `BUILDLOG.md`, `.env.example`, `.dockerignore` present). Hosted Stripe Dashboard Checkout UI / authenticated `stripe listen` remain unavailable regionally from the Philippines and are explicitly recorded in [`EVIDENCE.md`](../EVIDENCE.md).
**Last updated:** 2026-12-23

This directory is the authoritative description of what the service must do, what it does today, and how work is handed between humans and agents.
Read it before changing behavior, schema, or contracts.

Start with:

- [System overview](overview.md) — mission, actors, scope, plans, non-goals.
- [Constitution](constitution.md) — non-negotiable engineering rules (money, idempotency, secrets).
- [Architecture](architecture.md) — layers, request paths, scaffold gaps.
- [API](api.md) — every endpoint, header, status code and error body.
- [Data model](data/model.md) — tables, indexes and invariants.
- [Cross-agent contracts](coordination/contracts.md) — the shared values agents must not invent locally.
- [Delivery plan](delivery/plan.md) and [traceability](delivery/traceability.md) — phases, gates, and brief-to-spec mapping.
- [Agent roster](agents/README.md), [skills](skills/README.md), [handoffs](handoffs/README.md).

## One authoritative home per detail

| Detail | Owner document |
| --- | --- |
| Product scope, plans, non-goals | [overview.md](overview.md) |
| Engineering rules that outrank convenience | [constitution.md](constitution.md) |
| Component boundaries and data paths | [architecture.md](architecture.md) |
| Endpoint shapes, headers, status codes | [api.md](api.md) |
| Tables, columns, indexes, period rules | [data/model.md](data/model.md) |
| Money units, error codes, pricing constants, header names | [coordination/contracts.md](coordination/contracts.md) |
| Feature behavior and acceptance criteria | `features/<feature>/spec.md` |
| Why a hard choice was made | `decisions/NNNN-*.md` |
| Who does what, in which order, with which files | [delivery/plan.md](delivery/plan.md), [agents/README.md](agents/README.md) |
| Proof that a requirement works | `EVIDENCE.md` (entry format in [skills/capture-evidence.md](skills/capture-evidence.md)) |

Link between documents instead of copying tables. If two documents disagree, the more specific one wins in this order: `coordination/contracts.md` → `api.md` / `data/model.md` → feature spec → agent spec.
Fix the disagreement in the same change; never let an agent implement a local variant.

## Status vocabulary

Document state and delivery state are tracked separately.

- **Not implemented** — no code exists, or only a scaffold placeholder.
- **Implemented** — observed in code, with evidence recorded, and verification limits stated.
- **Agreed pending** — behavior accepted in these specs but not fully delivered.
- **Proposed** — an idea awaiting a decision. Never describe it as available.
- **Parked** — deliberately out of the current slice.

Delivery states: `Not started`, `In progress`, `In review`, `Done`, `Parked`.
`Done` means the agreed slice passed its acceptance checks; a later change reopens it.

Requirement IDs are stable and feature-prefixed: `TEN-`, `MET-`, `QTA-`, `COST-`, `BILL-`, `USG-`, `PLAT-`.
Never renumber an agreed requirement; mark it superseded and add a new one.
Open questions use `Q1`, `Q2` in chat and in the owning spec. Do not mix question numbers with requirement IDs.

## Feature index

| Feature | Spec | Owns | Delivery |
| --- | --- | --- | --- |
| [Tenancy and plans](features/tenancy-and-plans/spec.md) | `TEN-*` | Tenants, plan catalogue, subscription mirror, seed | Done |
| [Metering](features/metering/spec.md) | `MET-*` | Billable ingestion, idempotency ledger, usage events | Done |
| [Quota enforcement](features/quota-enforcement/spec.md) | `QTA-*` | Pre-flight quota checks, 429/402 responses, period counters | Done |
| [Cost calculation](features/cost-calculation/spec.md) | `COST-*` | Pinned pricing, token rates, integer money math | Done |
| [Stripe billing](features/stripe-billing/spec.md) | `BILL-*` | Checkout, signed webhooks, dedupe, plan sync | Done (automated; live CLI unrun) |
| [Usage reporting](features/usage-reporting/spec.md) | `USG-*` | `GET /v1/usage`, totals, period-close job | Done |

## Folder map and use cases

| Folder | Use it for | Do not use it for |
| --- | --- | --- |
| `features/<name>/spec.md` | Agreed behavior, current state, acceptance table | Task assignment or running notes |
| `coordination/` | Values and identifiers shared by several features or agents | One feature's internal design |
| `decisions/` | One dated, reversible-or-not choice with alternatives | Open brainstorming |
| `agents/` | Role cards: scope, files, definition of done, escalation | Product requirements |
| `skills/` | Repeatable procedures an agent executes (migration, webhook, evidence) | Decisions or roadmap |
| `handoffs/` | Transfer of context between sessions, agents or people | A second source of truth for behavior |
| `delivery/` | Phase order, gates, work-in-progress, brief traceability | Implemented behavior |
| `templates/` | Starting points for new documents | Filled-in specifications |

The living loop is: **agree a slice → write or update the owning spec → implement → verify → record evidence → reconcile the spec**.
Specs are living documents: update the existing feature instead of creating a numbered sibling for each iteration.
Drafting, clarifying and designing may overlap; agreement is required for intended behavior and shared contracts before dependent implementation.

## Rules for agents working in this repository

1. Load, in order: [AGENTS.md](../AGENTS.md) → this file → the owning feature spec → [contracts](coordination/contracts.md) → [api.md](api.md) and/or [data/model.md](data/model.md) → your [role card](agents/README.md).
2. State the requirement IDs you are implementing before editing. If no ID covers the work, stop and add a `Proposed` requirement or an open question instead of inventing behavior.
3. Edit only the paths your role card allows. Cross-boundary changes are coordinated through the orchestrator, not made silently.
4. Never weaken a contract to make a test pass. A failing acceptance check is information, not an obstacle.
5. Record verification honestly: what ran, what passed, what was not run. Claims without evidence are treated as not done.
6. Append decisions to the owning spec's "Decisions and revisions" section with a date, and add an ADR when the choice constrains other features.
7. Update [delivery/traceability.md](delivery/traceability.md) when a brief requirement changes state.

## Current versus proposed

All five HTTP routes (`GET /health`, `POST /v1/usage`, `GET /v1/usage`, `POST /v1/billing/checkout`, `POST /webhooks/stripe`), migrations, seed, `scripts/jobs/close-periods.js`, Docker build/compose, and `scripts/probes/stripe-billing-probe.js` are implemented and verified (`78/78` tests passing with `TEST_DATABASE_URL` set on both Docker PostgreSQL 16 and native PostgreSQL 18.4; see [`EVIDENCE.md`](../EVIDENCE.md)).
The reopened defects from the 2026-12-16 audit and the remaining DB verification gaps (`COST-005`, `USG-003`, `QTA-005`/`USG-005`) are all resolved and covered by automated acceptance tests.
Hosted Stripe Dashboard Checkout UI / authenticated `stripe listen` cannot be run from the Philippines due to regional Stripe account availability and are named in [`EVIDENCE.md`](../EVIDENCE.md).
