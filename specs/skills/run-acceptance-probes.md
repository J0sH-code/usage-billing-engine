# Run the acceptance probes

**Use when:** a phase gate is claimed complete, or before recording `EVIDENCE.md` for the five brief probes.
**Owner role:** Verification engineer.
**Requirement IDs it serves:** MET-002, QTA-002, BILL-005, BILL-003/004, COST-007.

## Inputs

- A running server and a migrated, seeded database.
- Stripe test mode configured for PROBE 3 and 4; if not, mark those probes blocked rather than faking them.
- A fresh tenant per probe, or a reset of counters and events between probes.

## Preconditions

- `npm test` passes; probes are behavioral, not a substitute for tests.
- You can read the database to count rows.
- No probe uses a live key or real card.

## Procedure

Run each probe from a clean state and capture the command and the relevant output.

1. **PROBE 1 — exactly once.** Send the same `POST /v1/usage` twice with one `Idempotency-Key`.
   Record both responses and `SELECT count(*) FROM usage_events WHERE idempotency_key = '…'`.
   Pass: one row, identical bodies, second response has `Idempotency-Replayed: true`.
2. **PROBE 2 — boundary.** Seed usage to `limit - 1`, send one request (expect `201`), then one more (expect `429`).
   Record used/limit/requested, `Retry-After`, and the unmodified event count after the rejection.
   Pass: boundary allowed, next rejected, counters unchanged by the rejection.
3. **PROBE 3 — checkout.** Create a session, pay with `4242 4242 4242 4242` in test mode, let the CLI forward the webhook.
   Record the tenant's plan and `GET /v1/usage` limits before and after.
   Pass: `free` → `pro` with Pro limits, without a restart.
4. **PROBE 4 — forged and duplicate.** Send a webhook with a bad signature (expect `400`, plan unchanged), then replay a real event (expect `200 duplicate`, one state change).
   Record the plan/status before and after and the `stripe_events` row count.
5. **PROBE 5 — pricing.** Create the published token event and one API call; compare `amountMicros` and the `GET /v1/usage` total with the pinned example.
   Pass: 6,750 + 200 = 6,950 µ$, with `pricingVersion` `2026-11-v1`.

After the probes, verify isolation once: tenant B cannot see tenant A's usage with its own header.

## Output artifacts

- Five transcripts in `EVIDENCE.md`, each with command, input, output excerpt and pass/fail.
- A one-line probe summary in the handoff.
- A `capstone.yaml` whose commands actually reproduce the setup.

## Checklist

- [ ] Fresh state per probe; counts are not inflated by earlier runs.
- [ ] Real output pasted, not paraphrased.
- [ ] Synthetic `stripe trigger` events labeled as synthetic.
- [ ] Blocked probes reported as blocked, with the missing prerequisite.
- [ ] No secret, key, full URL, email or payload dump in the transcript.
- [ ] Failures left failing; no assertion weakened.

## Failure modes and anti-patterns

- **Running all probes on one tenant without resets.** Boundary numbers become unreadable.
- **Claiming a Checkout probe from a mocked test.** Mocked coverage is valid; it is not PROBE 3.
- **Using `curl -s` and omitting the status.** Status codes are the point.
- **Re-running a failing probe until it passes.** That hides nondeterminism, which is the defect.

## Handoff

Report `PROBE-1 … PROBE-5` as pass/fail/blocked with the artifact path, plus anything a human must repeat manually.
