import { Effect } from "effect"

import type { Migration } from "../migration.ts"

const DEVICE = `CREATE TABLE device (
    id         TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    via        TEXT NOT NULL CHECK (via IN ('local', 'tailscale')),
    token_hash TEXT NOT NULL UNIQUE,
    created_at INTEGER NOT NULL,
    used_at    INTEGER NOT NULL
  ) STRICT`

export const deviceMigration: Migration = {
  id: "20261226000000_device",
  up: (sql) => Effect.asVoid(sql.unsafe(DEVICE)),
}
