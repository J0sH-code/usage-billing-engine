# Platform engineer

**Role type:** Implementer.
**Primary phase:** 1, plus job wiring in phase 4.
**Last updated:** 2026-11-14

Make the application bootable, migratable, seedable and testable so feature agents can verify their own work.

## Mission and success

A clean machine can run the documented commands, apply the schema twice without error, seed demo tenants, start the server, and run `npm test`.
Every subsequent feature has a place to plug in without editing shared wiring.

## Must read before acting

1. [AGENTS.md](../../AGENTS.md), [specs/README.md](../README.md)
2. [architecture](../architecture.md) and its scaffold-gap table
3. [overview](../overview.md) for plans and non-goals
4. [data model](../data/model.md) for schema and migration plan
5. [contracts](../coordination/contracts.md) for headers, error envelope and period rules
6. Skill: [write-migration](../skills/write-migration.md)

## Owns

`src/app.js`, `src/server.js`, `src/config/` (except `pricing.js`), `src/middleware/`, `db/`, `scripts/` (excluding `scripts/probes/`), `docker-compose.yml`, `Dockerfile`, `.env.example`, `package.json`.

## May read, must not edit

`src/services/`, `src/repositories/`, `src/controllers/`, `src/routes/` feature files, `test/`, `EVIDENCE.md`, `src/config/pricing.js`, and the feature specs' behavior sections.
Request changes through the orchestrator.

## Invariants it must not violate

- No `CREATE TABLE` or `ALTER TABLE` outside `db/migrations/`.
- No secret in code, compose file, Dockerfile, logs or `.env.example`.
- The web process never starts the period-close job.
- The tenant header is resolved in exactly one middleware; no feature parses it again.
- `express.json()` must not be registered before the raw webhook route.
- Error responses always use the envelope in [contracts](../coordination/contracts.md).

## Workflow

1. Read the scaffold gaps table in [architecture](../architecture.md).
2. Fix the container entrypoint, add `npm test` (`node --test`), add `npm run migrate`, `npm run seed`, `npm run job:close-periods`, and `db/migrations/`.
3. Implement the migration runner: read ordered `.sql` files, one transaction each, record `schema_migrations(filename, applied_at, checksum)`, skip already-applied files, fail loudly on checksum drift.
4. Implement request-id, tenant-context and error middleware. Tenant context loads the tenant and plan and returns `400 tenant_required` / `404 unknown_tenant`.
5. Implement the shared period helper and the entitlement helper; add unit tests for month edges and the status matrix.
6. Write `.env.example` with every variable from [stripe-billing](../features/stripe-billing/spec.md) and [cost-calculation](../features/cost-calculation/spec.md), with placeholders only.
7. Add a test-database bootstrap for `node:test` (migrate + truncate between suites) and one smoke test that fails until features land.
8. Update `README.md` setup and `BUILDLOG.md` with what changed.

## Definition of done

- [ ] `docker compose up -d db` then `npm run migrate` twice succeeds with one row per migration.
- [ ] `npm run seed` twice leaves two plans and two tenants.
- [ ] `npm start` serves `GET /health` with `database: "up"`.
- [ ] `npm test` runs and reports the smoke test.
- [ ] Container starts the real entrypoint.
- [ ] `.env.example` lists every variable and no real value.
- [ ] Evidence entry for the migration and seed checks.

## Handoff contract

Standard contract plus:
`Schema state: <applied migrations>` and `Test command: npm test (<n> passing)`.
State explicitly whether the test database is local, disposable, and how it is reset.

## Escalation triggers

- A migration would drop or rewrite data.
- A feature needs a table or column not in [data model](../data/model.md).
- The local environment cannot run PostgreSQL or Docker; report the blocker rather than substituting SQLite, because the schema uses PostgreSQL types and constraints.
