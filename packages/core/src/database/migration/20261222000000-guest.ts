import { Effect } from "effect"

import type { Migration } from "../migration.ts"

const GUEST_TABLE = `CREATE TABLE guest (
    environment_id TEXT PRIMARY KEY,
    public_key     TEXT NOT NULL UNIQUE,
    name           TEXT NOT NULL,
    created_at     INTEGER NOT NULL
  ) STRICT`

export const guestMigration: Migration = {
  id: "20261222000000_guest",
  up: (sql) =>
    Effect.gen(function* () {
      yield* sql.unsafe("ALTER TABLE environment ADD COLUMN public_key TEXT")
      yield* sql.unsafe(GUEST_TABLE)
    }),
}
