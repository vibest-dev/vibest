import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { ATTENTION_UI_COLUMNS, ATTENTION_UI_MIGRATION_ID } from "../schema.sql.ts"

export const attentionUiMigration: Migration = {
  id: ATTENTION_UI_MIGRATION_ID,
  up: (tx) =>
    Effect.forEach(ATTENTION_UI_COLUMNS, (column) => tx.unsafe(`ALTER TABLE attention ADD COLUMN ${column}`), {
      discard: true,
    }),
}
