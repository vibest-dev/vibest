import type { Migration } from "../migration.ts"
import { EVENT_LOG_MIGRATION_ID } from "../schema.sql.ts"

export const eventLogMigration: Migration = {
  id: EVENT_LOG_MIGRATION_ID,
  up: (tx) => tx`UPDATE kv SET key = 'event_log' WHERE key = 'ledger'`,
}
