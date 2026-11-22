# Feature name

**Document status:** Draft.
**Delivery status:** Not started.
**Last updated:** Set when creating the feature.
**Owner / reviewer:** Unassigned / unassigned.

This is a template, not an approved feature.
Copy it to `specs/features/<feature-name>/spec.md` and replace the prompts with actual information.
Remove sections that add no value; keep current, agreed pending, and proposed behavior distinct.

## Purpose and scope

Who needs this feature, what problem does it solve, and how does it fit the system?
State exclusions and the slice being discussed.

## Current implemented behavior

Record observed behavior with code references and verification limits.
If the feature is new, state that it is not implemented.

## Agreed pending behavior

Use stable feature-prefixed IDs for testable requirements (`TEN-`, `MET-`, `QTA-`, `COST-`, `BILL-`, `USG-`, `PLAT-`).
Record agreement date and scope only after actual confirmation.
Do not mark a proposed requirement agreed merely because this document exists.

## Proposals and open questions

Record unresolved product decisions and material technical choices.
When asking the user, reference questions as Q1, Q2, and so on in chat.
Keep durable requirement IDs separate from question numbering.

## Acceptance and verification

| Requirement | Observable acceptance condition | Implementation state | Verification evidence |
| --- | --- | --- | --- |
| Add when defined | Describe an observable result | Pending | Not run |

## API and backend approach

Describe server responsibilities, request/response contracts, and shared values.
For APIs include fields, types, nullability, examples, errors, headers, and units.
For data changes link [data/model.md](../data/model.md) and the migration.
Cite [contracts](../coordination/contracts.md) instead of restating money, header, or error rules.
Split into `api.md`, `design.md`, or `delivery.md` only when substantial detail warrants it; link instead of duplicating.

## Delivery and handoff

| Task | Owner | Status | Verification / dependency |
| --- | --- | --- | --- |
| Add when agreed | Unassigned | Pending | Define the check |

Keep this table here for small features or move it to `delivery.md` for larger ones.
Record current handoff, blockers, PR links, and the next verification step.
Owner values come from the [agent roster](../agents/README.md).

## Decisions and revisions

Record important dated decisions and why they changed.
Update the existing feature rather than creating a new numbered feature for each iteration.
Cross-cutting choices also get an ADR in `specs/decisions/`.
