import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { TASK_ATTENTION_MIGRATION_ID, TASK_ATTENTION_SCHEMA } from "../schema.sql.ts"

export const taskAttentionMigration: Migration = {
  id: TASK_ATTENTION_MIGRATION_ID,
  up: (tx) => Effect.forEach(TASK_ATTENTION_SCHEMA, (statement) => tx.unsafe(statement), { discard: true }),
}
