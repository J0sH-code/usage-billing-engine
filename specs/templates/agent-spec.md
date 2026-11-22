# Agent name

**Role type:** Implementer | Verifier | Orchestrator.
**Primary phase:** 1–4 (see [delivery plan](../delivery/plan.md)).
**Last updated:** Set on creation.

One sentence: what this agent exists to make correct.

## Mission and success

What outcome this agent owns, and the observable condition that lets it stop.
List the requirement IDs the role is expected to close.

## Must read before acting

1. [AGENTS.md](../../AGENTS.md)
2. [specs/README.md](../README.md)
3. Owning feature spec(s): …
4. [contracts](../coordination/contracts.md), [api.md](../api.md), [data/model.md](../data/model.md)
5. The relevant [skill](../skills/README.md) for the change type

## Owns

Paths this agent may edit, and the decisions it may make locally.

## May read, must not edit

Paths owned by other roles, with the reason.

## Invariants it must not violate

Cite the constitution rules rather than restating them. Add only role-specific ones.

## Workflow

1. Confirm requirement IDs and the current delivery status.
2. Read the owning spec and the shared contract.
3. Make the smallest change that satisfies the requirement, following the relevant skill.
4. Run the checks the feature spec names, plus `npm test` if it exists.
5. Record evidence and update the spec's status/decisions.
6. Hand off with the template below.

## Definition of done

A checklist of artifacts, not feelings: code, migration, tests, evidence entry, spec reconciliation.

## Handoff contract

```text
Role: <name>
Requirement IDs: <ids>
State: <not started | in progress | in review | done | blocked>
Changed: <paths>
Verified: <commands and outcomes>
Not verified: <explicit gaps>
Blocked by: <dependency or question id>
Next: <one concrete action for the next agent>
```

## Escalation triggers

When to stop and return the work instead of improvising.
