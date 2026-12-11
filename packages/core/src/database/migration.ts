import { randomId } from "@vibest/schema/id"
import { Clock, Effect } from "effect"
import { SqlClient, type SqlError } from "effect/sql"

import {
  APPEND_ONLY_TRIGGER,
  AUTOMATION_SCHEMA,
  BASELINE_MIGRATIONS,
  inspectSchema,
  LOG_SCHEMA,
  objectCount,
  PROJECTION_SCHEMA,
} from "./schema.sql.ts"

export type Migration = {
  readonly id: string
  readonly up: (tx: SqlClient.SqlClient) => Effect.Effect<void, SqlError.SqlError>
}

export const migrations: ReadonlyArray<Migration> = []

export const knownMigrations = (input: ReadonlyArray<Migration> = migrations): ReadonlySet<string> =>
  new Set([...BASELINE_MIGRATIONS, ...input.map((migration) => migration.id)])

const appliedIds = (sql: SqlClient.SqlClient) =>
  sql<{ id: string }>`SELECT id FROM migration`.pipe(Effect.map((rows) => new Set(rows.map((row) => row.id))))

const markApplied = (sql: SqlClient.SqlClient, id: string) =>
  Effect.gen(function* () {
    yield* sql`INSERT INTO migration (id, time_completed) VALUES (${id}, ${yield* Clock.currentTimeMillis})`
  })

export const installBaseline = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient

  for (const statement of [...LOG_SCHEMA, ...PROJECTION_SCHEMA, ...AUTOMATION_SCHEMA]) yield* sql.unsafe(statement)
  yield* sql`INSERT INTO kv (key, value) VALUES ('event_log', ${randomId()})`
})

const bootstrap = (sql: SqlClient.SqlClient, input: ReadonlyArray<Migration>) =>
  sql.withTransaction(
    Effect.gen(function* () {
      if ((yield* objectCount) > 0) return
      yield* installBaseline

      for (const id of knownMigrations(input)) yield* markApplied(sql, id)
    }),
  )

const pendingIn = (sql: SqlClient.SqlClient, input: ReadonlyArray<Migration>) =>
  appliedIds(sql).pipe(Effect.map((applied) => input.filter((migration) => !applied.has(migration.id))))

export const open = (input: ReadonlyArray<Migration> = migrations, schema?: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const known = knownMigrations(input)

    if ((yield* inspectSchema(known, schema)) === "empty") {
      yield* bootstrap(sql, input)

      return
    }

    yield* sql.withTransaction(
      Effect.gen(function* () {
        const pending = yield* pendingIn(sql, input)

        if (pending.length === 0) return
        yield* sql`DROP TRIGGER event_no_update`

        for (const migration of pending) {
          yield* migration.up(sql)
          yield* markApplied(sql, migration.id)
        }

        yield* sql.unsafe(APPEND_ONLY_TRIGGER)
        yield* inspectSchema(known, schema)
      }),
    )
  })
