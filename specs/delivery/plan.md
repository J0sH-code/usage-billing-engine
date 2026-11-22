# Delivery plan

**Status:** Agreed sequence 2026-11-14. No phase started.
**Last updated:** 2026-11-14

Four phases, each ending in a gate that must be observed, not assumed.
Phases may overlap in reading and design, but implementation starts only when the previous gate's artifacts exist.
Effort is roughly 30–45 focused hours in total; shrink scope before skipping a phase.

## Phase overview

| Phase | Outcome | Owner roles | Gate |
| --- | --- | --- | --- |
| 1. Design and foundation | A runnable, migratable, testable skeleton with the design recorded | Orchestrator, Platform | Clean setup reproduces the scaffold and the schema |
| 2. Core billing logic | Exactly-once metering, exact quota boundary, integer pricing, current-period read | Metering, Pricing | Duplicate and boundary probes pass |
| 3. Stripe integration | Checkout flips a tenant to Pro through verified webhooks | Billing | Checkout and forged/replayed probes pass |
| 4. Cost, reporting and finalization | Totals, close job, README, evidence, submission pack | Pricing, Platform, Verification | All five probes pass from a clean machine |

## Phase 1 — Design and foundation

The brief's design gate is satisfied by this spec set: [overview](../overview.md) (problem and scope), [data model](../data/model.md), [api](../api.md), [architecture](../architecture.md), and the [constitution](../constitution.md).
The brief asks for a one-page design document; the README will link these as that document rather than duplicating them.

Tasks:

1. Fix the container entrypoint, add `npm test`, `npm run migrate`, `npm run seed`, and `docker-compose.yml` for PostgreSQL 16.
2. Write the migration runner and the four migrations from [data/model](../data/model.md).
3. Add request-id, tenant-context and error-envelope middleware; add the period and entitlement helpers.
4. Seed both plans and two demo tenants, idempotently.
5. Add the test-database harness and one smoke test.
6. Complete `.env.example`; verify `.env` is ignored.
7. Add `capstone.yaml` with the real commands and `EVIDENCE.md` with the setup entries.

**Gate 1** — all of these observed:

- `npm run migrate` twice: second run applies nothing, no error.
- `npm run seed` twice: still two plans, two tenants.
- `npm start`, then `GET /health` returns `200` and `database: "up"`.
- `npm test` runs and reports the smoke test.
- `SELECT` on `plans` shows the published limits and prices.
- No secret present in tracked files (`git grep` for key patterns).

## Phase 2 — Core billing logic

Tasks:

1. Pricing module, `halfUp`, `priceEvent`, and the worked-example tests (Pricing).
2. Validator, claim/replay transaction, quota reservation, response snapshot (Metering).
3. Route and controller wiring for `POST /v1/usage`; error formatter for `402`/`429` (Metering).
4. Aggregate read query and `GET /v1/usage` (Pricing).
5. Focused tests: concurrency, key reuse, boundary, oversized request, disabled entitlement, cross-tenant isolation.

**Gate 2** — all of these observed:

- Same request twice: one event, identical bodies.
- Same request concurrently: one event, no 500.
- 999 of 1,000 allowed; 1,000 of 1,000 rejected with `429` and `Retry-After`.
- `past_due` tenant rejected with `402` before quota math.
- `GET /v1/usage` total equals the sum of stored event amounts.
- `npm test` passes.

## Phase 3 — Stripe integration

Tasks:

1. Stripe client factory with the test-mode guard and `503` when unconfigured (Billing/Platform).
2. Checkout endpoint with redirect validation and metadata (Billing).
3. Raw-body webhook route, signature verification, dedupe ledger (Billing).
4. Three handlers with idempotent upserts and plan synchronization (Billing).
5. Fixture tests for every event type and failure mode; manual CLI run.

**Gate 3** — all of these observed:

- Test-mode Checkout with card `4242 4242 4242 4242` moves the tenant `free → pro`.
- `GET /v1/usage` reports Pro limits immediately after the webhook.
- Forged signature: `400`, plan and subscription unchanged.
- Replayed event: `duplicate: true`, one state change.
- Handler failure then retry: `500` then success, event eventually `processed`.
- No Stripe key or signing secret in any artifact.

## Phase 4 — Cost, reporting and finalization

Tasks:

1. Period-close job with retries, alert logging and non-zero exit on failure (Platform).
2. Verify rollup totals against the pinned example (Pricing/Verification).
3. Run all five probes on a fresh database and record transcripts (Verification).
4. README: what it does, ASCII architecture diagram, exact run and seed steps, documented boundary rule, limitations.
5. `capstone.yaml` verified by running its own commands; `EVIDENCE.md` complete; `BUILDLOG.md` honest.
6. Final scope audit: every implemented behavior has a requirement; every requirement row states its real state.

**Gate 4** — final:

- [ ] All five brief probes pass or are explicitly blocked with a reason.
- [ ] `EVIDENCE.md` has one entry per requirement and probe, with real output.
- [ ] A clean clone can run the documented commands and reproduce a billable request.
- [ ] `README.md` limitations section names every unverified area (auth, out-of-order webhooks, historical API).
- [ ] No secrets, no live mode, no committed `.env`.
- [ ] The plan numbers in `plans`, README and `GET /v1/usage` agree.

## Work-in-progress rules

- At most three parallel implementation streams: Platform, Metering+Pricing, Billing. Verification runs alongside, not after.
- One agent owns a shared file at a time: `src/app.js`, `package.json`, `README.md`, `.env.example`, `specs/api.md`, `specs/coordination/`.
- A stream that is blocked on a shared edit hands off the exact requested change instead of editing the file.
- No stream starts a new requirement while its previous acceptance row is unverified.
- Every merge-ready change updates its owning spec in the same commit range.

## Artifact checklist for submission

| Artifact | Owner | Content |
| --- | --- | --- |
| `README.md` | Orchestrator | Purpose, ASCII diagram, setup, seed, boundary rule, limitations |
| `capstone.yaml` | Verification | `run`, `seed`, `test`, `base_url`, probe endpoints |
| `EVIDENCE.md` | Verification | One entry per requirement and probe |
| `BUILDLOG.md` | Orchestrator | Where AI helped, where it was wrong, what changed |
| `.env.example` | Platform | Every variable, placeholders only |
| `specs/` | Orchestrator | This living specification set |
| `db/migrations/` | Platform | Ordered schema |
| `test/` | Verification | `node:test` suites |

## Risk register

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Docker/PostgreSQL unavailable on the machine | No schema, no verification | Document a native PostgreSQL fallback; surface the blocker early in Phase 1 |
| Stripe CLI or test account unavailable | PROBE 3/4 unverifiable | Keep mocked coverage; mark probes blocked; do not substitute live mode |
| Shared file contention between agents | Rework, conflicting edits | Ownership table and handoff requests for shared files |
| Scope creep from stretch goals | Core incomplete | Stretch goals only after Gate 4; no new endpoints without a requirement |
| Evidence written from memory | Review failure | Capture in the same session as the run; verification re-runs probes |
| Windows path and shell differences | Commands fail for reviewer | Document one shell, use portable npm scripts, avoid OS-specific paths |

## Stretch goals (only after Gate 4)

Overage billing, invoices, 80%/100% usage alerts, proration, Stripe reconciliation job, and a broader test suite.
Each needs its own feature spec and acceptance table; none is authorized by this plan.
