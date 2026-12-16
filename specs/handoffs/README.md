# Handoffs

**Last updated:** 2026-12-16

A handoff transfers context between sessions, agents or people.
It is **not** a second source of truth: behavior lives in the owning feature spec, and a handoff that contradicts it is wrong by definition.

## When to write one

- A different role takes over the work.
- A session ends mid-slice, or work is blocked.
- An external brief or conversation is being imported into the repository.
- A gate passes and the next phase starts.

## What a good handoff contains

Use [the template](../templates/handoff.md). It must let the next agent start without reading the chat log:

- the requirement IDs and their real state;
- what is verified, with commands and outcomes;
- what is not verified, named explicitly;
- decisions taken, with links;
- open questions with the provisional default in force;
- one concrete next action.

## What a handoff must not contain

- Secrets, keys, connection strings or customer data.
- A restatement of the whole architecture; link it.
- Optimistic claims ("should work", "basically done").
- A new requirement invented during the handoff. Propose it in the owning spec instead.

## Retention and authority

Handoffs are append-only history. Do not rewrite an old handoff after the fact; write a new one that supersedes it.
When a handoff's finding is accepted, record it in the owning spec and link back. From then on the spec is authoritative.

## Index

| Handoff | Date | Coverage | State |
| --- | --- | --- | --- |
| [Brief intake](2026-11-14-brief-intake.md) | 2026-11-14 | Converts the capstone brief into this spec system; phase 1 dispatch | Superseded by 2026-12-16 audit |
| [Repository audit](2026-12-16-repo-audit.md) | 2026-12-16 | Full test & probe audit against capstone brief; reopens quota & reporting defects, scopes Phase 3 & submission gaps | Superseded by 2026-12-16 implementation complete |
| [Implementation complete](2026-12-16-implementation-complete.md) | 2026-12-16 | All audit defects fixed, Phase 3 Stripe billing & submission pack implemented, 69/69 tests verified | Active |
