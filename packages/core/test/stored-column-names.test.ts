import { assert, describe, it } from "@effect/vitest"
import { open } from "@vibest/core/database/migration"
import { testIdentity } from "@vibest/core/fakes/db"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"

const entities = [
  "session",
  "project",
  "process",
  "execution",
  "parent",
  "recipient",
  "issue",
  "attention",
  "message",
  "environment",
]

const kept = new Set([
  "event.created",
  "migration.time_completed",
  "automation.time_created",
  "automation.time_updated",
  "workflow_run.time_created",
  "workflow_run.time_updated",
  "workflow_step.time_created",
  "workflow_step.time_updated",
])

describe("stored column names", () => {
  it.effect(
    "follow the naming rules: no remote for an environment, entity references end in _id, instants in _at, durations in _ms",
    () =>
      Effect.gen(function* () {
        yield* open(testIdentity.id)
        const sql = yield* SqlClient.SqlClient

        const columns = yield* sql<{ table: string; column: string; type: string }>`SELECT m.name AS "table",
            p.name AS "column", p.type FROM sqlite_master m, pragma_table_info(m.name) p
          WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'`

        assert.isNotEmpty(columns)
        assert.deepStrictEqual(
          columns
            .filter(
              ({ column, type }) =>
                column.includes("remote") ||
                entities.includes(column) ||
                (type === "INTEGER" &&
                  !column.endsWith("_at") &&
                  /(^time_|_time$|(created|updated|completed|started|ended|seen)$)/.test(column)) ||
                (/(timeout|duration|elapsed)/.test(column) && !column.endsWith("_ms")),
            )
            .map(({ table, column }) => `${table}.${column}`)
            .filter((at) => !kept.has(at)),
          [],
        )
      }).pipe(Effect.provide(memorySqlite)),
  )
})
