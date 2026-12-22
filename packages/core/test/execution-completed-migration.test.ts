import { assert, describe, it } from "@effect/vitest"
import { open } from "@vibest/core/database/migration"
import {
  AUTOMATION_SCHEMA,
  BASELINE_MIGRATIONS,
  BEFORE_GUEST_SCHEMA,
  ENVIRONMENT_MIGRATION_ID,
  EXECUTION_COMPLETED_MIGRATION_ID,
  EXECUTION_TABLE,
  LOG_SCHEMA,
  SUCCEEDED_EXECUTION_TABLE,
} from "@vibest/core/database/schema.sql"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Environment } from "@vibest/schema/environment"
import { Effect, Exit } from "effect"
import { SqlClient } from "effect/sql"

const L = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const S = "ses_aaaaaaaaaaaa0000000000000A"
const OUTCOMES = ["succeeded", "failed", "interrupted", "lost", "not_started", null] as const

const beforeMigration = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const projections = BEFORE_GUEST_SCHEMA.map((ddl) => (ddl === EXECUTION_TABLE ? SUCCEEDED_EXECUTION_TABLE : ddl))

  for (const ddl of [...LOG_SCHEMA, ...projections, ...AUTOMATION_SCHEMA]) yield* sql.unsafe(ddl)

  for (const id of [...BASELINE_MIGRATIONS, ENVIRONMENT_MIGRATION_ID])
    yield* sql`INSERT INTO migration VALUES (${id}, 1)`
  yield* sql`INSERT INTO kv VALUES ('event_log', 'log'), ('environment_id', ${L})`

  for (const [i, outcome] of OUTCOMES.entries())
    yield* sql`INSERT INTO execution (session_id, id, allocated_at, outcome, reply, ended_at, owner)
      VALUES (${S}, ${i + 1}, ${i}, ${outcome}, ${`reply ${i}`}, ${outcome === null ? null : i}, ${outcome === null ? 1 : 0})`
  yield* sql`INSERT INTO event_sequence VALUES (${S}, 3)`
  const data = (executionId: number) => JSON.stringify({ sessionId: S, executionId })
  yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data) VALUES
    ('one', ${S}, 1, 1, 'session.execution.succeeded.1', ${data(1)}),
    ('two', ${S}, 2, 2, 'session.execution.failed.1', ${data(2)}),
    ('three', ${S}, 3, 3, 'session.execution.succeeded.1', ${data(7)})`

  return sql
})

const executions = (sql: SqlClient.SqlClient) =>
  sql`SELECT session_id, id, process_id, typed, allocated_at, started_at, outcome, failure, failure_kind, reply, ended_at, owner
    FROM execution ORDER BY id`

const events = (sql: SqlClient.SqlClient) =>
  sql`SELECT position, id, aggregate_id, seq, created, type, data FROM event ORDER BY position`

describe("execution completed migration", () => {
  it.effect("renames succeeded to completed in executions and stored events and leaves everything else as it was", () =>
    Effect.gen(function* () {
      const sql = yield* beforeMigration
      const rowsBefore = yield* executions(sql)
      const eventsBefore = yield* events(sql)
      yield* open(L)
      const rowsAfter = yield* executions(sql)
      const eventsAfter = yield* events(sql)

      assert.strictEqual(rowsAfter.length, rowsBefore.length)
      assert.deepStrictEqual(
        rowsAfter,
        rowsBefore.map((row) => (row.outcome === "succeeded" ? { ...row, outcome: "completed" } : row)),
      )
      assert.strictEqual(eventsAfter.length, eventsBefore.length)
      assert.deepStrictEqual(
        eventsAfter,
        eventsBefore.map((event) =>
          event.type === "session.execution.succeeded.1" ? { ...event, type: "session.execution.completed.1" } : event,
        ),
      )
      assert.strictEqual((yield* sql`SELECT 1 FROM migration WHERE id = ${EXECUTION_COMPLETED_MIGRATION_ID}`).length, 1)
      assert.isTrue(
        Exit.isFailure(
          yield* Effect.exit(
            sql`INSERT INTO execution (session_id, id, allocated_at, outcome) VALUES (${S}, 99, 0, 'succeeded')`,
          ),
        ),
      )
      assert.isTrue(Exit.isFailure(yield* Effect.exit(sql`UPDATE event SET type = 'x' WHERE id = 'one'`)))
      yield* sql`INSERT INTO execution (session_id, id, allocated_at, owner) VALUES (${S}, 98, 0, 0)`
      assert.isTrue(
        Exit.isFailure(
          yield* Effect.exit(sql`INSERT INTO execution (session_id, id, allocated_at, owner) VALUES (${S}, 97, 0, 1)`),
        ),
      )
    }).pipe(Effect.provide(memorySqlite)),
  )

  it.effect("a fresh database gets the completed outcome without the migration doing work", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* open(L)
      assert.strictEqual((yield* sql`SELECT 1 FROM migration WHERE id = ${EXECUTION_COMPLETED_MIGRATION_ID}`).length, 1)
      yield* sql`INSERT INTO execution (session_id, id, allocated_at, outcome) VALUES (${S}, 1, 0, 'completed')`
    }).pipe(Effect.provide(memorySqlite)),
  )
})
