import { Effect } from "effect"

import type { Migration } from "../migration.ts"
import {
  APPEND_ONLY_TRIGGER,
  EXECUTION_COMPLETED_MIGRATION_ID,
  EXECUTION_TABLE,
  PROJECTION_SCHEMA,
} from "../schema.sql.ts"

const OPEN_INDEX = PROJECTION_SCHEMA.find((ddl) => ddl.startsWith("CREATE UNIQUE INDEX execution_open"))!

export const executionCompletedMigration: Migration = {
  id: EXECUTION_COMPLETED_MIGRATION_ID,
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
