# Delivery plan

**Status:** Reconciled 2026-12-16. Phases 1–4 implemented and passing automated verification (`69/69` tests with PostgreSQL 18.4); all Layer 1 submission pack files present (`README.md`, `capstone.yaml`, `EVIDENCE.md`, `BUILDLOG.md`, `.env.example`). Live Stripe CLI test-mode Checkout and Docker engine execution remain environment-pending and explicitly documented.
**Last updated:** 2026-12-16

Four phases, each ending in a gate that must be observed, not assumed.
Phases may overlap in reading and design, but implementation starts only when the previous gate's artifacts exist.
Effort is roughly 30–45 focused hours in total; shrink scope before skipping a phase.

## Phase overview

| Phase | Outcome | Owner roles | Gate | Current state (2026-12-16) |
| --- | --- | --- | --- | --- |
| 1. Design and foundation | A runnable, migratable, testable skeleton with the design recorded | Orchestrator, Platform | Clean setup reproduces the scaffold and the schema | **Done** (native PostgreSQL 18.4; migrations with checksum check, seed, health, `capstone.yaml`, `npm test` glob fixed; Docker engine stopped locally) |
| 2. Core billing logic | Exactly-once metering, exact quota boundary, integer pricing, current-period read | Metering, Pricing | Duplicate and boundary probes pass | **Done** — PROBE 1, PROBE 2, 6-way concurrent 999/1,000 race, downgraded cross-quota fix, post-upgrade replay, layering & PROBE 5 all pass |
| 3. Stripe integration | Checkout flips a tenant to Pro through verified webhooks | Billing | Checkout and forged/replayed probes pass | **Done (automated)** — `BILL-001`…`BILL-012` implemented and verified with real Stripe SDK HMAC signatures + mocked outbound API; live Stripe CLI unrun locally |
| 4. Cost, reporting and finalization | Totals, close job, README, evidence, submission pack | Pricing, Platform, Verification | All five probes pass from a clean machine | **Done (automated)** — `close-periods.js` fixed & fault-tested; `README.md`, `capstone.yaml`, `EVIDENCE.md`, `BUILDLOG.md`, `.env.example` complete; live CLI/Docker noted as unrun |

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

**Gate 4** — final (verified 2026-12-16):

- [x] All five brief probes pass in automated acceptance tests (PROBE 1, 2, 5 also verified on live `npm start` server; PROBE 3 & 4 verified via real Stripe SDK HMAC signatures + mocked outbound Checkout API; live Stripe CLI/hosted UI explicitly noted as unrun in `EVIDENCE.md`).
- [x] `EVIDENCE.md` has one entry per requirement and probe, with real `69/69` output and exact `34/35` unit-only counts.
- [x] Clean setup commands documented and verified natively (`migrate`, `seed`, `test`, `start`, `job:close-periods`) and declared in `capstone.yaml`; Docker engine execution noted as unrun on this host.
- [x] `README.md` limitations section names every unverified area (auth, live Stripe CLI/Docker status, out-of-order webhooks Q9, historical API).
- [x] No secrets, no live mode, no committed `.env`, and `BILL-008` startup refusal of `sk_live_` verified.
- [x] The plan numbers in `plans`, `README.md`, and `GET /v1/usage` agree.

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
