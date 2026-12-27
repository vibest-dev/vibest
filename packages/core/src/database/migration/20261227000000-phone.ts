import { Effect } from "effect"

import type { Migration } from "../migration.ts"

const GUEST_TABLE = `CREATE TABLE guest (
    id             TEXT PRIMARY KEY,
    kind           TEXT NOT NULL CHECK (kind IN ('environment', 'phone')),
    environment_id TEXT UNIQUE,
    public_key     TEXT NOT NULL UNIQUE,
    name           TEXT NOT NULL,
    created_at     INTEGER NOT NULL,
    used_at        INTEGER
  ) STRICT`

export const phoneMigration: Migration = {
  id: "20261227000000_phone",
  up: (sql) =>
    Effect.gen(function* () {
      yield* sql.unsafe("ALTER TABLE guest RENAME TO guest_before")
      yield* sql.unsafe(GUEST_TABLE)
      yield* sql.unsafe(`INSERT INTO guest (id, kind, environment_id, public_key, name, created_at)
        SELECT environment_id, 'environment', environment_id, public_key, name, created_at FROM guest_before`)
      yield* sql.unsafe("DROP TABLE guest_before")
    }),
}
