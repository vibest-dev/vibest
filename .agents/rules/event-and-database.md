# Event and Database

1. **Event definitions live in `@vibest/schema`**, split one file per domain (`project-event.ts`, `session-event.ts`, `process-event.ts`, `machine-event.ts`), built with `Event.durable({ type: "<domain>.<event>", durable: { aggregate, version }, schema })`, `Event.ephemeral(...)`, `Event.inventory(...)`, and `Event.durableMap(...)` (`packages/schema/src/event.ts`).
2. **Explicit entity IDs**: `projectId`, `sessionId`, `processId`, `messageId`, and `requestId` are generated up front as explicit identifiers, never coupled to SQLite `event.seq` autoincrement numbers.
3. **Atomic event + projection commits**: all durable mutations execute inside `bus.transaction` within per-domain stores (`ProjectStore`, `SessionStore`, `InboxStore`, `RemoteStore`) co-located inside vertical domain slices (`packages/core/src/<domain>/{sql*.ts,store.ts,projector.ts}`). The exception is the operational `automation` table, written directly with no events ([AUTO4](../../docs/features/automation.md)). `packages/core/src/database/` holds only the pure domain-agnostic storage engine (`Database.Service`, `schema.sql.ts`, `rows.ts`, `event-log.ts`, `migration.ts` + `migration/`).
4. **SQLite schema and concurrency invariants**:
   - Explicitly retry `PRAGMA journal_mode = WAL` and pre-open `inspectSchema` on `LockTimeoutError` / `ConnectionError` (SQLite's `PRAGMA journal_mode = WAL` bypasses `busy_timeout`).
   - Enforce `PRAGMA foreign_keys = ON`.
   - Restrict on-disk `vibest.db`, `vibest.db-wal`, and `vibest.db-shm` to owner-only `0o600` permissions on POSIX (`PRIVATE_FILE` in `database/database.ts`, applied in `platform-bun/src/bun.ts` after `inspectFile` accepts an existing database).
   - Maintain monotonic `event_sequence` and store `versionedType` (`<type>.<version>`) in the `event` table.
   - Start up without dropping or replaying projections on every boot: open rebuilds the read model from the log only when a migration ran or the projection DDL in `schema.sql.ts` changed. A migration (`packages/core/src/database/migration.ts`, recorded in the `migration` table) changes only stored facts whose shape no previous decoder reads; it never writes the read model.
