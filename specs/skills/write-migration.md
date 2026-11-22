# Write a migration

**Use when:** adding or changing a table, column, constraint, index or seed-independent schema object.
**Owner role:** Platform engineer.
**Requirement IDs it serves:** PLAT-004 and any feature that changes the schema.

## Inputs

- The entity and constraints are already described in [data/model](../data/model.md).
- The migration filename follows `YYYYMMDDNNNN_short_description.sql` and is greater than every existing file.
- No applied migration needs editing. If one does, stop: write a new migration instead.

## Preconditions

- `DATABASE_URL` points at a disposable local database.
- `npm run migrate` exists and records applied files.

## Procedure

1. Read [data/model](../data/model.md) for the exact columns, types, checks and indexes. Do not add a column the spec does not describe.
2. Create `db/migrations/<timestamp>_<name>.sql`.
3. Use `CREATE TABLE IF NOT EXISTS` only when the table is genuinely optional; otherwise let a duplicate fail loudly.
4. Add `NOT NULL` with defaults where backfill is possible; for an existing table with rows, add nullable, backfill, then set `NOT NULL` in the same file.
5. Add constraints with names (`usage_events_type_check`) so later errors are readable.
6. Add every index the spec names, and no speculative ones.
7. Keep the file transaction-safe: no `CREATE INDEX CONCURRENTLY`, no `VACUUM`.
8. Run `npm run migrate`, then run it again. The second run must do nothing.
9. Query `information_schema` or `\d <table>` and confirm columns, types and indexes.
10. If a feature test needs the schema, run that suite; do not run the whole suite for a schema-only change.

## Output artifacts

- One new migration file.
- `schema_migrations` row on apply.
- Updated [data/model](../data/model.md) only if the spec changed; the spec leads, the migration follows.

## Checklist

- [ ] Filename sorts after all applied migrations.
- [ ] No applied file was edited.
- [ ] Money columns are `bigint` and named `*_micros`.
- [ ] Tenant-owned tables include `tenant_id` and an index that starts with it.
- [ ] Unique constraint exists exactly where the spec requires it.
- [ ] Re-running migrate is a no-op.
- [ ] No data was dropped or rewritten.

## Failure modes and anti-patterns

- **Editing an applied migration.** Other environments will not re-run it; the schema silently diverges.
- **Adding an index "for later".** It costs writes and hides which query is actually slow.
- **Using `text` for money.** Destroys the integer guarantee.
- **Backfilling with `UPDATE` outside the transaction.** A partial run leaves rows that the `NOT NULL` then rejects.
- **Putting seed rows in a migration.** Seeds must be re-runnable and changeable without a new migration.

## Handoff

Report the migration filename, what it adds, the `\d` output summary, and the migrate-twice result.
The next agent must not need to inspect the SQL to know the resulting shape; the spec and this report must be sufficient.
