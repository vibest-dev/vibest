import { Effect } from "effect"
import { SqlClient } from "effect/sql"

export const beforeStoredNames = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  for (const statement of [
    "ALTER TABLE session RENAME COLUMN origin_machine_id TO origin_remote_id",
    "ALTER TABLE session_edge RENAME COLUMN to_machine_id TO to_remote_id",
    "ALTER TABLE machine RENAME COLUMN machine_id TO remote_id",
    "ALTER TABLE outbox RENAME COLUMN machine_id TO remote_id",
    "ALTER TABLE outbox RENAME COLUMN type TO kind",
    "DROP INDEX outbox_machine",
    "CREATE INDEX outbox_remote ON outbox (remote_id, seq) WHERE acked_at IS NULL",
    "ALTER TABLE project_repository RENAME COLUMN identity TO remote_url",
  ])
    yield* sql.unsafe(statement)
})
