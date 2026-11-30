import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { PROJECT_ARCHIVE_MIGRATION_ID } from "../schema.sql.ts"

export const projectArchiveMigration: Migration = {
  id: PROJECT_ARCHIVE_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      const columns = yield* tx<{ name: string }>`SELECT name FROM pragma_table_info('project')`

      if (!columns.some((column) => column.name === "archived_at"))
        yield* tx`ALTER TABLE project ADD COLUMN archived_at INTEGER`
    }),
}
