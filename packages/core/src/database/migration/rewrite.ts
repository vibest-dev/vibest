import { Effect } from "effect"
import type { SqlClient } from "effect/sql"

import { MIGRATION_TABLE } from "../schema.sql.ts"

export const SUFFIX_LENGTH = 14

const LEDGER_TABLES = ["event", "event_sequence", "kv", MIGRATION_TABLE]

export const suffixFor = (old: string) => old.replaceAll("-", "").slice(-SUFFIX_LENGTH)

export const counted = () => {
  const counters = new Map<number, number>()

  return (at: number) => {
    const next = (counters.get(at) ?? 0) + 1
    counters.set(at, next)

    return next
  }
}

export const rewriteTables = (tx: SqlClient.SqlClient, rewrite: (value: string) => string) =>
  Effect.gen(function* () {
    const tables = yield* tx<{ name: string }>`SELECT name FROM sqlite_schema
      WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ${tx.in(LEDGER_TABLES)}`

    for (const { name: table } of tables) {
      const columns = yield* tx<{ name: string }>`SELECT name FROM pragma_table_info(${table}) WHERE type = 'TEXT'`

      for (const { name: column } of columns) {
        const rows = yield* tx.unsafe<{ r: number; v: string }>(
          `SELECT rowid AS r, "${column}" AS v FROM "${table}" WHERE "${column}" IS NOT NULL`,
        )

        for (const row of rows) {
          const next = rewrite(row.v)

          if (next !== row.v) yield* tx.unsafe(`UPDATE "${table}" SET "${column}" = ? WHERE rowid = ?`, [next, row.r])
        }
      }
    }
  })
