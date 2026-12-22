import { Effect } from "effect"

import type { Migration } from "../migration.ts"

const EXECUTION_TABLE = `CREATE TABLE execution (
    session_id   TEXT NOT NULL,
    id           INTEGER NOT NULL,
    process_id   INTEGER,
    typed        TEXT,
    allocated_at INTEGER NOT NULL,
    started_at   INTEGER,
    outcome      TEXT CHECK (outcome IN ('completed', 'failed', 'interrupted', 'lost', 'not_started')),
    failure      TEXT,
    failure_kind TEXT CHECK (failure_kind IN ('limit')),
    reply        TEXT,
    ended_at     INTEGER,
    owner        INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, id)
  ) STRICT`

const OPEN_INDEX = `CREATE UNIQUE INDEX execution_open ON execution (session_id) WHERE owner = 1`

const APPEND_ONLY_TRIGGER = `CREATE TRIGGER event_no_update BEFORE UPDATE ON event
    BEGIN SELECT RAISE(ABORT, 'event is append-only'); END`

export const executionCompletedMigration: Migration = {
  id: "20261214000000_execution_completed",
  up: (sql) =>
    Effect.gen(function* () {
      yield* sql.unsafe("ALTER TABLE execution RENAME TO previous_execution")
      yield* sql.unsafe(EXECUTION_TABLE)
      yield* sql`INSERT INTO execution (session_id, id, process_id, typed, allocated_at, started_at, outcome, failure,
        failure_kind, reply, ended_at, owner)
      SELECT session_id, id, process_id, typed, allocated_at, started_at,
        CASE WHEN outcome = 'succeeded' THEN 'completed' ELSE outcome END, failure, failure_kind, reply, ended_at, owner
      FROM previous_execution`
      yield* sql.unsafe("DROP TABLE previous_execution")
      yield* sql.unsafe(OPEN_INDEX)
      yield* sql.unsafe("DROP TRIGGER event_no_update")
      yield* sql`UPDATE event SET type = 'session.execution.completed' || substr(type, length('session.execution.succeeded') + 1)
        WHERE type LIKE 'session.execution.succeeded.%'`
      yield* sql.unsafe(APPEND_ONLY_TRIGGER)
    }),
}
