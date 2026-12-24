import type { Migration } from "../migration.ts"

export const sessionNeedsLookMigration: Migration = {
  id: "20261223000000_session_needs_look",
  up: (sql) => sql.unsafe("ALTER TABLE session ADD COLUMN needs_look INTEGER NOT NULL DEFAULT 0"),
}
