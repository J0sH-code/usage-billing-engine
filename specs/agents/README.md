# Agent roster and dispatch protocol

**Status:** Baseline 2026-11-14.
**Last updated:** 2026-11-14

These cards exist so a coding agent can start work without re-deriving scope, ownership, or the definition of done.
A card is a role, not a person or a model; one session may switch roles only by reloading the new card and its documents.

## Roster

| Agent | Card | Phase | Owns | Primary requirement IDs |
| --- | --- | --- | --- | --- |
| Orchestrator | [orchestrator.md](orchestrator.md) | All | Sequencing, contract arbitration, spec reconciliation | All; no direct feature implementation |
| Platform engineer | [platform-engineer.md](platform-engineer.md) | 1 | App wiring, config, middleware, migrations, seed, jobs, compose | PLAT-001…010, TEN-001/007, USG-004 wiring |
| Metering engineer | [metering-engineer.md](metering-engineer.md) | 2 | Ingestion, idempotency transaction, quota reservation | MET-001…010, QTA-001…009 |
| Pricing engineer | [pricing-engineer.md](pricing-engineer.md) | 2, 4 | `priceEvent`, pricing constants, rollup read model | COST-001…008, USG-001…008 |
| Billing engineer | [billing-engineer.md](billing-engineer.md) | 3 | Checkout, webhooks, dedupe, subscription sync | BILL-001…012, TEN-003…006 |
| Verification engineer | [verification-engineer.md](verification-engineer.md) | Every phase gate | Tests, probes, `EVIDENCE.md`, `capstone.yaml` | Acceptance checks for every feature, PLAT-009 |

## Dispatch order

1. Platform lands the skeleton: config, migrations, tenant context, error envelope, seed, `npm test` wiring. Nothing else can be verified without it.
2. Pricing and Metering proceed in parallel once the schema exists. Pricing owns constants and the read model; Metering owns the write transaction and imports pricing rather than duplicating it.
3. Billing starts when the tenant and subscription tables exist; it does not wait for metering, but it must not touch counters.
4. Verification runs at each gate, not only at the end. Its first job is the harness and a failing placeholder test, so no feature is "done" without a runnable check.

Only one agent edits a shared file at a time. The shared files are `src/app.js`, `package.json`, `README.md`, `.env.example`, and anything under `specs/coordination/` or `specs/api.md`.
The orchestrator serializes those edits; agents request them in a handoff rather than editing directly.

## Shared protocol

Every agent, every session:

1. **Load context** in this order: `AGENTS.md` → `specs/README.md` → owning feature spec → `coordination/contracts.md` → `api.md` / `data/model.md` → your card → the skill for the change type.
2. **Name the requirement IDs** before editing. If the work is not covered, stop: propose a requirement (`Proposed`) or a question, do not invent behavior.
3. **Check the current state** rather than trusting the spec's memory: read the file you are about to change, run the existing test command if one exists.
4. **Edit only owned paths.** Crossing a boundary requires an explicit handoff request.
5. **Verify with the named command**, not a substitute. If a check cannot run, say so and why.
6. **Record evidence** using [capture-evidence](../skills/capture-evidence.md). Numbers in evidence must be reproducible by a reviewer.
7. **Reconcile the spec**: update implementation state, acceptance rows, and the decisions log in the same change.
8. **Hand off with the contract** below, even when the next agent is the same role in a new session.

## Handoff contract (all roles)

```text
Role:
Requirement IDs:
State: not started | in progress | in review | done | blocked
Changed: paths
Verified: commands + results
Not verified: explicit gaps
Blocked by: dependency or Q-number
Next: one concrete action
```

## Escalation

Escalate to the orchestrator when a requirement needs a new endpoint, table, column, header, status code, dependency, or when a contract appears wrong.
Escalate immediately, before writing code, when a task implies weakening a test, logging a secret, using a live Stripe key, or changing money semantics.

## Definition of done for any role

- [ ] Requirement IDs are implemented as written, with no unrelated behavior change.
- [ ] The owning spec's acceptance row states `Implemented` with the check that proves it.
- [ ] `npm test` (or the named focused command) passes, and the output is recorded.
- [ ] `EVIDENCE.md` has an entry naming the requirement, the command, and the observed result.
- [ ] No secret, key, customer identifier or payload is in code, logs or evidence.
- [ ] Handoff contract filled in; next action is concrete.
