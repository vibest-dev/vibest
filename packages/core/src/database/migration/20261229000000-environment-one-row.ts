import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { uuid } from "./20261213000000-environment.ts"

const ENVIRONMENT_TABLE = `CREATE TABLE environment (
    environment_id TEXT PRIMARY KEY CHECK (${uuid("environment_id")}),
    name           TEXT NOT NULL,
    public_key     TEXT UNIQUE,
    ssh            TEXT,
    relay          TEXT,
    admitted_at    INTEGER,
    calls_me       TEXT,
    CHECK (ssh IS NULL OR relay IS NULL),
    CHECK (public_key IS NOT NULL OR (relay IS NULL AND admitted_at IS NULL))
  ) STRICT`

export const environmentOneRowMigration: Migration = {
  id: "20261229000000_environment_one_row",
  up: (sql) =>
    Effect.gen(function* () {
      yield* sql.unsafe("ALTER TABLE environment RENAME TO previous_environment")
      yield* sql.unsafe(ENVIRONMENT_TABLE)
      yield* sql`INSERT INTO environment (environment_id, name, public_key, ssh, relay, admitted_at, calls_me)
        SELECT known.id, coalesce(e.name, r.name, g.name), coalesce(e.public_key, g.public_key),
          CASE WHEN e.public_key IS NULL THEN e.target END,
          CASE WHEN e.public_key IS NOT NULL THEN e.target END,
          g.created_at, r.calls_me
        FROM (SELECT environment_id AS id FROM previous_environment
          UNION SELECT environment_id FROM guest UNION SELECT id FROM remote) known
        LEFT JOIN previous_environment e ON e.environment_id = known.id
        LEFT JOIN guest g ON g.environment_id = known.id
        LEFT JOIN remote r ON r.id = known.id`

      for (const table of ["previous_environment", "guest", "remote"]) yield* sql.unsafe(`DROP TABLE ${table}`)
    }),
}
