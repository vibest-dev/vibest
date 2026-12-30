import { Effect } from "effect"

import type { Migration } from "../migration.ts"

export const devicePushMigration: Migration = {
  id: "20261230000000_device_push",
  up: (sql) =>
    sql
      .unsafe("ALTER TABLE device ADD COLUMN push_token TEXT")
      .pipe(Effect.andThen(sql.unsafe("ALTER TABLE device ADD COLUMN push_public_key TEXT")), Effect.asVoid),
}
