import type { Migration } from "../migration.ts"
import { EVENT_INDEX_MIGRATION_ID } from "../schema.sql.ts"

export const eventIndexMigration: Migration = {
  id: EVENT_INDEX_MIGRATION_ID,
  up: (tx) => tx`DROP INDEX IF EXISTS event_aggregate_type_seq`,
}
