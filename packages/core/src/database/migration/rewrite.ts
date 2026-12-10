import { Effect } from "effect"
import type { SqlClient } from "effect/sql"

export const SUFFIX_LENGTH = 14

export const suffixFor = (old: string) => old.replaceAll("-", "").slice(-SUFFIX_LENGTH)

export const counted = () => {
  const counters = new Map<number, number>()

  return (at: number) => {
    const next = (counters.get(at) ?? 0) + 1
    counters.set(at, next)

    return next
  }
}

export const rewriteAutomation = (tx: SqlClient.SqlClient, rewrite: (value: string) => string) =>
  Effect.gen(function* () {
    const columns = yield* tx<{ name: string }>`SELECT name FROM pragma_table_info('automation') WHERE type = 'TEXT'`

    for (const { name: column } of columns) {
      const rows = yield* tx.unsafe<{ r: number; v: string }>(
        `SELECT rowid AS r, "${column}" AS v FROM automation WHERE "${column}" IS NOT NULL`,
      )

      for (const row of rows) {
        const next = rewrite(row.v)

        if (next !== row.v) yield* tx.unsafe(`UPDATE automation SET "${column}" = ? WHERE rowid = ?`, [next, row.r])
      }
    }
  })
