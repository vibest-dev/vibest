import { assert, describe, it } from "@effect/vitest"
import { open } from "@vibest/core/database/migration"
import { Actor } from "@vibest/schema/event"
import { memorySqlite } from "@vibest/testkit/bun"
import { testIdentity } from "@vibest/testkit/unit-helpers"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

const snake = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)

const ACTOR_COLUMNS = new Set([
  ...Actor.members.flatMap((member) => Object.keys(member.fields).map(snake)),
  "environment_name",
  "execution_id",
])

describe("database columns", () => {
  it.effect(
    "an entity reference ends in _id, and who acted is stored as actor_<field> (sender_<field> in the inbox) of the Actor's fields",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* open(testIdentity.id)

        const columns = yield* sql<{ table: string; column: string }>`SELECT m.name AS "table", c.name AS "column"
          FROM sqlite_schema m JOIN pragma_table_info(m.name) c WHERE m.type = 'table'`

        assert.isNotEmpty(columns)
        assert.sameMembers(
          columns
            .filter(({ column }) => column.endsWith("_environment_name"))
            .map(({ table, column }) => `${table}.${column}`),
          ["inbox.sender_environment_name", "outbox.actor_environment_name"],
        )
        assert.deepStrictEqual(
          yield* sql`SELECT m.name, c.name FROM sqlite_schema m
            JOIN pragma_index_list(m.name) i JOIN pragma_index_info(i.name) c
            WHERE m.type = 'table' AND c.name IN ('sender_environment_name', 'actor_environment_name')`,
          [],
          "historical environment names are display-only, never keys",
        )
        assert.deepStrictEqual(
          columns
            .filter(({ column }) => /(^|_)(session|project|remote|issue|execution|environment)$/.test(column))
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
