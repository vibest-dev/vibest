import type { Migration } from "../migration.ts"
import { EVENT_NO_DELETE_MIGRATION_ID, NO_DELETE_TRIGGER } from "../schema.sql.ts"

export const eventNoDeleteMigration: Migration = {
  id: EVENT_NO_DELETE_MIGRATION_ID,
  up: (tx) => tx.unsafe(NO_DELETE_TRIGGER),
}
