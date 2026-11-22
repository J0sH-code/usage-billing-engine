# Skill name

**Use when:** the trigger condition in one sentence.
**Owner role:** which agent normally executes this.
**Requirement IDs it serves:** list or "any".

## Inputs

What must already exist or be decided before starting.
If an input is missing, stop and ask rather than inventing it.

## Preconditions

Checks to run first (schema applied, tenant seeded, env present).

## Procedure

1. Numbered, concrete steps in execution order.
2. Name the file to open and what to add.
3. Include the exact command to run where one exists.
4. State what to do when the step fails.

## Output artifacts

Files created or updated, and the shape of the result.

## Checklist

- [ ] Every contract value came from `specs/coordination/contracts.md`.
- [ ] No silent behavior change outside the requirement.
- [ ] Evidence captured.
- [ ] Owning spec reconciled.

## Failure modes and anti-patterns

The mistakes this skill exists to prevent, with the reason.

## Handoff

What the next agent needs to know, and what must not be re-done.
