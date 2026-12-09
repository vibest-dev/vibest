import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import { VOCABULARY_MIGRATION_ID } from "../schema.sql.ts"

export const vocabularyMigration: Migration = {
  id: VOCABULARY_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      yield* tx`ALTER TABLE session RENAME COLUMN name TO title`
      yield* tx`CREATE TABLE execution_next (
        session_id   TEXT NOT NULL,
        id           INTEGER NOT NULL,
        process_id   INTEGER,
        typed        TEXT,
        allocated_at INTEGER NOT NULL,
        started_at   INTEGER,
        outcome      TEXT CHECK (outcome IN ('succeeded', 'failed', 'interrupted', 'lost', 'not_started')),
        failure      TEXT,
        failure_kind TEXT CHECK (failure_kind IN ('limit')),
        reply        TEXT,
        ended_at     INTEGER,
        owner        INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (session_id, id)
      ) STRICT`
      yield* tx`INSERT INTO execution_next SELECT session_id, id, process_id, typed, booked_at, started_at,
        CASE outcome WHEN 'completed' THEN 'succeeded' ELSE outcome END, failure, failure_kind, reply, ended_at, owner
        FROM execution`
      yield* tx`DROP TABLE execution`
      yield* tx`ALTER TABLE execution_next RENAME TO execution`
      yield* tx`CREATE UNIQUE INDEX execution_open ON execution (session_id) WHERE owner = 1`
    }),
}
