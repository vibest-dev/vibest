import { assert, describe, it } from "@effect/vitest"
import { open } from "@vibest/core/database/migration"
import { Actor } from "@vibest/schema/event"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

const snake = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)

const ACTOR_COLUMNS = new Set([
  ...Actor.members.flatMap((member) => Object.keys(member.fields).map(snake)),
  "key",
  "execution_id",
])

describe("database columns", () => {
  it.effect(
    "an entity reference ends in _id, and who acted is stored as actor_<field> (sender_<field> in the inbox) of the Actor's fields",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* open()

        const columns = yield* sql<{ table: string; column: string }>`SELECT m.name AS "table", c.name AS "column"
          FROM sqlite_schema m JOIN pragma_table_info(m.name) c WHERE m.type = 'table'`

        assert.isNotEmpty(columns)
        assert.deepStrictEqual(
          columns
            .filter(({ column }) => /(^|_)(session|project|remote|issue|execution)$/.test(column))
            .map(({ table, column }) => `${table}.${column}`),
          [],
        )
        assert.deepStrictEqual(
          columns
            .filter(({ table, column }) => {
              const prefix = table === "inbox" ? "sender_" : "actor_"
              const [, field] = /^(?:actor|sender)_(.+)$/.exec(column) ?? []

              return field !== undefined && (!column.startsWith(prefix) || !ACTOR_COLUMNS.has(field))
            })
            .map(({ table, column }) => `${table}.${column}`),
          [],
        )
      }).pipe(Effect.provide(memorySqlite)),
  )
})
