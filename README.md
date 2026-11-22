# FlyRank Usage Metering & Billing Engine

Minimal Node.js, Express, and PostgreSQL scaffold for the FlyRank capstone.

## Current scope

- Layered Express structure: routes, controllers, and configuration/data access.
- `GET /health` endpoint.
- PostgreSQL connection configuration through `DATABASE_URL`.
- Safe environment-variable template and Git ignore rules.

Billing, usage ingestion, plans, invoices, and authentication are intentionally not implemented yet.

## Run locally

1. Copy `.env.example` to `.env` and adjust the PostgreSQL connection string.
2. Install dependencies with `npm install`.
3. Start the server with `npm start`.
4. Check `http://localhost:3000/health`.

When PostgreSQL is unavailable, the health endpoint reports a degraded status instead of exposing connection details.

## Specifications

The behavior this service must implement is specified in [`specs/`](specs/README.md):

- [`specs/overview.md`](specs/overview.md) — scope, plan limits and non-goals.
- [`specs/architecture.md`](specs/architecture.md) — layers, request paths and scaffold gaps.
- [`specs/api.md`](specs/api.md) — endpoints, headers and status codes.
- [`specs/data/model.md`](specs/data/model.md) — schema, indexes and invariants.
- [`specs/coordination/contracts.md`](specs/coordination/contracts.md) — money units, pricing constants and error codes.
- [`specs/delivery/plan.md`](specs/delivery/plan.md) — phases, gates and required artifacts.

Agents should start at [`AGENTS.md`](AGENTS.md).

## Suggested next implementation order

Superseded by [`specs/delivery/plan.md`](specs/delivery/plan.md); kept only as historical scaffold guidance.
