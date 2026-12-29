import { Effect } from "effect"

import type { Migration } from "../migration.ts"

const DEVICE_TABLE = `CREATE TABLE device (
    id         TEXT PRIMARY KEY,
    public_key TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    used_at    INTEGER NOT NULL
  ) STRICT`

export const deviceMigration: Migration = {
  id: "20261227000000_device",
  up: (sql) => Effect.asVoid(sql.unsafe(DEVICE_TABLE)),
}
