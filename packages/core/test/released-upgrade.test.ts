import { assert, describe, it } from "@effect/vitest"
import { open } from "@vibest/core/database/migration"
import { installReleased, RELEASED } from "@vibest/core/fakes/released-schemas"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Environment } from "@vibest/schema/environment"
import { Effect, Layer, Struct } from "effect"
import { SqlClient } from "effect/sql"

const L = Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")

const tablesAfterOpen = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* open(L)

  return yield* sql`SELECT type, name, sql FROM sqlite_schema ORDER BY type, name`
})

describe("a database of an earlier release", () => {
  for (const release of Struct.keys(RELEASED)) {
    it.effect(`with the tables of ${release} opens with exactly the tables of a new database`, () =>
      Effect.gen(function* () {
        const fresh = yield* tablesAfterOpen.pipe(Effect.provide(Layer.fresh(memorySqlite)))
        yield* installReleased(release, L)
        assert.deepStrictEqual(yield* tablesAfterOpen, fresh)
      }).pipe(Effect.provide(memorySqlite)),
    )
  }
})
