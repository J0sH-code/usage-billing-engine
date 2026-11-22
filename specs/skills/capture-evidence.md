# Capture evidence

**Use when:** a requirement's acceptance condition has been observed and must be recorded, or a gate is being closed.
**Owner role:** Any role; the verification engineer owns the file's consistency.
**Requirement IDs it serves:** all.

## Inputs

- The requirement ID and its acceptance condition from the owning spec.
- A command or manual procedure that a reviewer could repeat.
- The actual observed output.

## Preconditions

- The check ran in the current code state, not an earlier one.
- The output contains no secret, key, customer email, full checkout URL or payload dump.

## Procedure

1. Run the check one final time after the last code change.
2. Copy the command exactly as executed, including method, path, headers (redacted) and body.
3. Copy a short real excerpt of the output: status line, relevant JSON fields, row counts, test name.
4. Write one entry in `EVIDENCE.md` using the format below, in requirement-ID order.
5. State the verification level honestly: `automated test`, `manual curl`, `Stripe CLI`, `partial`.
6. If a requirement was only partly exercised, add a `Gap:` line naming what remains.
7. Confirm the owning spec's acceptance row points at the same check.

## Output artifacts

`EVIDENCE.md` entry format:

```markdown
## MET-002 — Exactly one event per idempotency key

**Level:** automated test + manual transcript
**Command:** npm test -- --test-name-pattern "duplicate"
**Result:** 1 passing; usage_events count = 1 after two identical requests
**Transcript:**
    POST /v1/usage  Idempotency-Key: probe-1  -> 201 (event 0f5f…)
    POST /v1/usage  Idempotency-Key: probe-1  -> 201, Idempotency-Replayed: true
    SELECT count(*) -> 1
**Gap:** none
```

One entry per requirement, plus one per brief probe (`PROBE-1` … `PROBE-5`).
Keep it short enough that a reviewer scans it in minutes.

## Checklist

- [ ] Requirement ID matches the spec exactly.
- [ ] Command is reproducible from a clean setup.
- [ ] Output is real, not reconstructed from memory.
- [ ] Counts and amounts are exact integers.
- [ ] Redactions are marked (`sk_test_…redacted`), not silently removed.
- [ ] Gaps and blocked checks are stated.
- [ ] No claim exceeds what was run.

## Failure modes and anti-patterns

- **Pasting a test name without output.** Proves a test exists, not that it passes.
- **Recording an earlier run.** A later change invalidates it.
- **"Works as expected".** Not evidence; the expected value must be visible.
- **Omitting the failing probe.** Missing evidence is graded as not done, and honesty is graded separately.
- **Including a real key to "prove" test mode.** That is a repo-hygiene failure.

## Handoff

State which requirement IDs now have evidence, which are still unproven, and the next check to run.
