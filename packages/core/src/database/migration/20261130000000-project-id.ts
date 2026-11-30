import { Identifier } from "@vibest/schema/identifier"
import { Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Migration, ProjectMove } from "../migration.ts"
import { PROJECT_ID_MIGRATION_ID } from "../schema.sql.ts"
import { counted, rewriteTables, suffixFor } from "./rewrite.ts"

const OLD_PROJECT_ID =
  /(?<![0-9a-f])(?:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-f]{40})(?![0-9a-f])/g

type EventRow = {
  readonly position: number
  readonly aggregate: string
  readonly data: string
}

const projectIds = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const counter = counted()

    const found = yield* tx<{ aggregate: string; created: number }>`SELECT aggregate_id AS aggregate,
      MIN(created) AS created FROM event WHERE type LIKE 'project.%' AND substr(aggregate_id, 1, 4) <> 'prj_'
      GROUP BY aggregate_id ORDER BY MIN(created), MIN(position), aggregate_id`

    return new Map(
      found.map(({ aggregate, created }) => [
        aggregate,
        `prj_${Identifier.encode(false, created, counter(created), suffixFor(aggregate))}`,
      ]),
    )
  })

const rewriteLedger = (tx: SqlClient.SqlClient, ids: ReadonlyMap<string, string>, rewrite: (value: string) => string) =>
  Effect.gen(function* () {
    const sequences = yield* tx<{ aggregate: string; seq: number }>`SELECT aggregate_id AS aggregate, seq
      FROM event_sequence WHERE ${tx.in("aggregate_id", [...ids.keys()])}`

    for (const row of sequences)
      yield* tx`INSERT INTO event_sequence (aggregate_id, seq) VALUES (${ids.get(row.aggregate)!}, ${row.seq})`

    const events = yield* tx<EventRow>`SELECT position, aggregate_id AS aggregate, data FROM event ORDER BY position`

    for (const event of events) {
      const aggregate = ids.get(event.aggregate) ?? event.aggregate
      const data = rewrite(event.data)

      if (aggregate !== event.aggregate || data !== event.data)
        yield* tx`UPDATE event SET aggregate_id = ${aggregate}, data = ${data} WHERE position = ${event.position}`
    }

    yield* tx`DELETE FROM event_sequence WHERE ${tx.in("aggregate_id", [...ids.keys()])}`
  })

export const projectIdMigration: Migration = {
  id: PROJECT_ID_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      const ids = yield* projectIds(tx)

      if (ids.size === 0) return []
      const rewrite = (value: string) => value.replace(OLD_PROJECT_ID, (old) => ids.get(old) ?? old)
      yield* rewriteLedger(tx, ids, rewrite)
      yield* rewriteTables(tx, rewrite)

      return [...ids].map(([from, to]): ProjectMove => ({ from, to }))
    }),
}
