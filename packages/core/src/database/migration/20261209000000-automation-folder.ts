import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { AUTOMATION_FOLDER_MIGRATION_ID } from "../schema.sql.ts"

export const automationFolderMigration: Migration = {
  id: AUTOMATION_FOLDER_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      const columns = yield* tx<{ name: string }>`SELECT name FROM pragma_table_info('automation')`

      if (columns.some((column) => column.name === "directory")) yield* tx`ALTER TABLE automation DROP COLUMN directory`
    }),
}
