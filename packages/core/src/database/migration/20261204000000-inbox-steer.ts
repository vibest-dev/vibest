import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { INBOX_STEER_MIGRATION_ID } from "../schema.sql.ts"

export const inboxSteerMigration: Migration = {
  id: INBOX_STEER_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      const columns = yield* tx<{ name: string }>`SELECT name FROM pragma_table_info('inbox')`

      if (!columns.some((column) => column.name === "steer"))
        yield* tx`ALTER TABLE inbox ADD COLUMN steer INTEGER NOT NULL DEFAULT 0 CHECK (steer IN (0, 1))`
    }),
}
