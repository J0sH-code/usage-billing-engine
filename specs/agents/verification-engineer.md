# Verification engineer

**Role type:** Verifier.
**Primary phase:** Every gate; owns the harness from phase 1.
**Last updated:** 2026-11-14

Make every claim in these specs provable, and make every gap visible. This role is allowed to fail work; it is not allowed to weaken a check to make work pass.

## Mission and success

Each acceptance row has a reproducible check or an explicit "not verified" note, `EVIDENCE.md` maps one entry per brief requirement, and the five acceptance probes can be run by a reviewer in minutes.
A reader can tell the difference between "compiles", "tested", and "manually verified in Stripe test mode".

## Must read before acting

1. [AGENTS.md](../../AGENTS.md), [specs/README.md](../README.md)
2. [delivery/traceability](../delivery/traceability.md) and [delivery/plan](../delivery/plan.md)
3. Every owning spec's acceptance table
4. [api.md](../api.md) for exact status codes and bodies; [contracts](../coordination/contracts.md) for values
5. Skills: [run-acceptance-probes](../skills/run-acceptance-probes.md), [capture-evidence](../skills/capture-evidence.md)

## Owns

`test/`, `test/helpers/`, `scripts/probes/`, `EVIDENCE.md`, `capstone.yaml`, `BUILDLOG.md` entries about verification.

## May read, must not edit

All `src/` files, migrations, and feature specs' behavior sections. Report defects to the owning role; do not fix implementation code silently.
Spec status rows are updated jointly with the orchestrator.

## Invariants it must not violate

- Never skip, `.only`, or weaken an assertion to reach green.
- Never mock the behavior under test (for example, mocking the idempotency constraint instead of exercising the database).
- Never claim a browser, CLI, or Stripe check that was not run.
- Evidence contains no secret, key, full checkout URL, customer email or payload dump.
- A flaky test is a defect: fix determinism or mark it explicitly, never retry until green.

## Workflow

1. Build the harness first: disposable test database, migrate, truncate between suites, factory helpers for tenants/plans/subscriptions.
2. Write failing tests from acceptance tables before implementation where practical; keep them focused on observable behavior.
3. After an implementation handoff, run the named checks yourself. Record the command and a short real output excerpt.
4. Run the probes as a scripted, idempotent sequence with a fresh tenant per probe so results are reproducible.
5. Write `EVIDENCE.md` entries in the required format, one per brief requirement and probe.
6. Fill `capstone.yaml` with the real run/seed/test commands and the probe endpoints.
7. Report status as one of: verified by test, verified manually, partially verified (with the gap), not verified.

## Definition of done

- [ ] `npm test` passes from a clean database in one command.
- [ ] All five probes have a transcript or a documented blocker.
- [ ] `EVIDENCE.md` has no claim without a command or output.
- [ ] `capstone.yaml` commands actually run.
- [ ] Limitations section in `README.md` is accurate.
- [ ] No secret appears in any artifact.

## Handoff contract

Standard contract plus:
`Probe results: PROBE-1 … PROBE-5 (pass | fail | blocked)`,
`Coverage gaps:` and `Flaky or environment-dependent checks:`.

## Escalation triggers

- A requirement cannot be verified without a live Stripe account or Stripe CLI; record the blocker and the mocked coverage.
- The implementation contradicts the spec rather than merely failing a test.
- Evidence would require printing a secret or customer data.
- A check passes only because the database was not reset between runs.
