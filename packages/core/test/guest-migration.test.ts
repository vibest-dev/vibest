import { assert, describe, it } from "@effect/vitest"
import { open } from "@vibest/core/database/migration"
import {
  AUTOMATION_SCHEMA,
  BASELINE_MIGRATIONS,
  BEFORE_GUEST_SCHEMA,
  ENVIRONMENT_MIGRATION_ID,
  EXECUTION_COMPLETED_MIGRATION_ID,
  LOG_SCHEMA,
} from "@vibest/core/database/schema.sql"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Environment } from "@vibest/schema/environment"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const L = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
const P = Environment.Id.make("bbbbbbbb-bbbb-4bbb-9bbb-bbbbbbbbbbbb")

const tables = (sql: SqlClient.SqlClient) =>
  sql`SELECT type, name, sql FROM sqlite_schema WHERE type = 'table' ORDER BY name`

describe("guest migration", () => {
  it.effect("keeps the ssh environments and ends with the tables of a fresh database", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      for (const ddl of [...LOG_SCHEMA, ...BEFORE_GUEST_SCHEMA, ...AUTOMATION_SCHEMA]) yield* sql.unsafe(ddl)

      for (const id of [...BASELINE_MIGRATIONS, ENVIRONMENT_MIGRATION_ID, EXECUTION_COMPLETED_MIGRATION_ID])
        yield* sql`INSERT INTO migration VALUES (${id}, 1)`
      yield* sql`INSERT INTO kv VALUES ('event_log', 'log'), ('environment_id', ${L})`
      yield* sql`INSERT INTO environment (environment_id, name, target, connected_at, created_at)
        VALUES (${P}, 'mb', 'root@mb', 2, 1)`
      yield* open(L)
      assert.deepStrictEqual(yield* sql`SELECT * FROM environment`, [
        { environmentId: P, name: "mb", target: "root@mb", connectedAt: 2, createdAt: 1, publicKey: null },
      ])
      assert.deepStrictEqual(yield* sql`SELECT * FROM guest`, [])

      const fresh = yield* Effect.gen(function* () {
        const db = yield* SqlClient.SqlClient
        yield* open(L)

        return yield* tables(db)
      }).pipe(Effect.provide(Layer.fresh(memorySqlite)))

      assert.deepStrictEqual(yield* tables(sql), fresh)
    }).pipe(Effect.provide(memorySqlite)),
  )
})
