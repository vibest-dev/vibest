import { assert, describe, it } from "@effect/vitest"
import { open } from "@vibest/core/database/migration"
import { EVENT_NO_DELETE_MIGRATION_ID, inspectSchema } from "@vibest/core/database/schema.sql"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Exit } from "effect"
import { SqlClient } from "effect/sql"

describe("20261210000003_event_no_delete", () => {
  it.effect("a log from before the migration opens, then refuses deletes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* open()
      yield* sql`DROP TRIGGER event_no_delete`
      yield* sql`DELETE FROM migration WHERE id = ${EVENT_NO_DELETE_MIGRATION_ID}`
      assert.strictEqual(yield* inspectSchema(), "ready")
      yield* sql`INSERT INTO event_sequence (aggregate_id, seq) VALUES ('a', 1)`
      yield* sql`INSERT INTO event (id, aggregate_id, seq, created, type, data) VALUES ('e', 'a', 1, 1, 't.1', '{}')`

      yield* open()

      assert.strictEqual(yield* inspectSchema(), "ready")
      assert.isTrue(Exit.isFailure(yield* Effect.exit(sql`DELETE FROM event`)))
      assert.deepStrictEqual(yield* sql`SELECT id FROM event`, [{ id: "e" }])
    }).pipe(Effect.provide(memorySqlite)),
  )
})
