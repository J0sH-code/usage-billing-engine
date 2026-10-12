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

## Suggested next implementation order

1. Add database migrations and the core usage/customer/plan schema.
2. Add validated usage-event ingestion.
3. Add metering and invoice calculation services.
4. Add persistence-backed billing endpoints and tests.
