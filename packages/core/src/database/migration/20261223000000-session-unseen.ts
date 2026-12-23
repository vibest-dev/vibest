import type { Migration } from "../migration.ts"

export const sessionUnseenMigration: Migration = {
  id: "20261223000000_session_unseen",
  up: (sql) => sql.unsafe("ALTER TABLE session ADD COLUMN unseen INTEGER NOT NULL DEFAULT 0"),
}
