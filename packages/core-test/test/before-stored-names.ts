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
    "ALTER TABLE project_repository RENAME COLUMN url TO remote_url",
    "ALTER TABLE outbox RENAME COLUMN text TO content",
    "ALTER TABLE outbox RENAME COLUMN recipient_session_id TO recipient",
    "ALTER TABLE inbox RENAME COLUMN text TO content",
    "ALTER TABLE inbox ADD COLUMN steer INTEGER NOT NULL DEFAULT 0 CHECK (steer IN (0, 1))",
    "UPDATE inbox SET steer = 1 WHERE delivery = 'steer'",
    "ALTER TABLE inbox DROP COLUMN delivery",
  ])
    yield* sql.unsafe(statement)
})

export const inboxBeforeStoredNames = (statement: string) =>
  statement
    .replace("text                   TEXT    NOT NULL", "content TEXT NOT NULL")
    .replace(
      "delivery               TEXT    NOT NULL DEFAULT 'queue' CHECK (delivery IN ('steer', 'queue'))",
      "steer INTEGER NOT NULL DEFAULT 0 CHECK (steer IN (0, 1))",
    )
