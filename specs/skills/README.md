# Agent skills

**Last updated:** 2026-11-14

A skill is a procedure, not a specification.
It tells an agent the order of operations, the exact file and command, and the mistakes to avoid for one kind of change.
Behavior still comes from the owning feature spec.

| Skill | Use when | Typical role |
| --- | --- | --- |
| [write-migration](write-migration.md) | Adding or changing tables, columns, constraints or indexes | Platform |
| [implement-idempotent-endpoint](implement-idempotent-endpoint.md) | Building a write endpoint that must be safe under retries | Metering |
| [implement-money-math](implement-money-math.md) | Computing, storing, summing or formatting money | Pricing |
| [implement-stripe-webhook](implement-stripe-webhook.md) | Receiving, verifying or reacting to Stripe events | Billing |
| [run-acceptance-probes](run-acceptance-probes.md) | Proving the five capstone behaviors end to end | Verification |
| [capture-evidence](capture-evidence.md) | Recording that a requirement works | Any role |

## How to use a skill

1. Confirm the skill's trigger actually applies; do not run a procedure because it is convenient.
2. Read its "Inputs" and "Preconditions". A missing input is a reason to stop, not to improvise.
3. Follow the procedure in order. Where it says "stop", stop.
4. Produce the output artifacts and run the checklist before handing off.

## Adding a skill

Copy [the template](../templates/skill.md).
Keep it under roughly 80 lines: a skill that needs a page of theory is a spec.
Link to the requirement IDs and contracts instead of restating them.
If two skills overlap, merge them or define which one owns the overlap.
