# Agent instructions

Usage Metering & Billing Engine: a small Node.js/Express/PostgreSQL service that meters usage, enforces quotas, prices usage in integer money, and mirrors Stripe test-mode subscriptions through verified webhooks.

The authoritative specification is in [specs/](specs/README.md). This file is only the router and the hard rules.

## Read in this order

1. [specs/README.md](specs/README.md) — status vocabulary, folder map, feature index.
2. [specs/constitution.md](specs/constitution.md) — non-negotiables.
3. The owning feature spec under `specs/features/<feature>/spec.md`.
4. [specs/coordination/contracts.md](specs/coordination/contracts.md) — money units, headers, error codes, pricing constants, quota rule.
5. [specs/api.md](specs/api.md) and/or [specs/data/model.md](specs/data/model.md).
6. Your role card in [specs/agents/](specs/agents/README.md) and the skill for the change type in [specs/skills/](specs/skills/README.md).
7. [specs/delivery/plan.md](specs/delivery/plan.md) for the current phase and gate.

## Hard rules

- Money is integer micro-dollars (`1 USD = 1_000_000 µ$`), computed with `BigInt`. No floats, no cents, no strings in arithmetic.
- A billable request is idempotent by database constraint, not by pre-check or in-memory cache. One key, one event.
- Quota is checked and reserved in the same transaction that records the event. The boundary is inclusive: `used + requested <= limit`.
- `429` = allowance exhausted; `402` = subscription not entitled. Messages name the quota, the numbers and the reset time.
- Stripe is test mode only. Verify webhook signatures on the raw body; dedupe by event ID before dispatch. Never set a plan from client input.
- Never log, commit or paste a secret. `.env` is git-ignored; `.env.example` holds placeholders only.
- Schema changes only through `db/migrations/`; never edit an applied migration.
- Routes contain no SQL; services contain no `req`/`res`; repositories contain no business rules.
- Verify with the command the spec names. Never weaken a test to pass. Report what was not run.
- Do not add an endpoint, table, column, status code, dependency or feature without a requirement ID.

## Commands (target; see the delivery plan for current state)

```bash
docker compose up -d db
npm install
npm run migrate
npm run seed
npm test
npm start                 # http://localhost:3000/health
npm run job:close-periods
stripe listen --forward-to localhost:3000/webhooks/stripe
```

## Change protocol

1. Name the requirement IDs you are implementing; stop if none covers the work.
2. Edit only paths your role owns.
3. Run the named checks; capture evidence with [specs/skills/capture-evidence.md](specs/skills/capture-evidence.md).
4. Update the owning spec's acceptance row and decisions log in the same change.
5. Hand off using the contract in [specs/agents/README.md](specs/agents/README.md#handoff-contract-all-roles).

## Scope guards

No authentication, invoices, proration, overage billing, alerts, historical usage API, dashboard, or live Stripe mode. Those are recorded non-goals; propose a feature spec instead of implementing them.
