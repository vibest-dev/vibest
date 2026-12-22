import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { GUEST_MIGRATION_ID, GUEST_TABLE } from "../schema.sql.ts"

export const guestMigration: Migration = {
  id: GUEST_MIGRATION_ID,
  up: (sql) =>
    Effect.gen(function* () {
      yield* sql.unsafe("ALTER TABLE environment ADD COLUMN public_key TEXT")
      yield* sql.unsafe(GUEST_TABLE)
    }),
}
