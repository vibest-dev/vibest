import { Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Migration } from "../migration.ts"
import { SESSION_CHOICE_MIGRATION_ID, SESSION_WAITING_INDEX } from "../schema.sql.ts"

type EventRow = {
  readonly position: number
  readonly aggregate: string
  readonly type: string
  readonly data: string
}

type Choice = {
  readonly harness: string
  readonly provider?: string
  readonly model?: string
  readonly runtime: string
}

const choiceOf = (started: Choice): Choice => ({
  harness: started.harness,
  ...(started.provider !== undefined && { provider: started.provider }),
  ...(started.model !== undefined && { model: started.model }),
  runtime: started.runtime,
})

const rewritten = (event: EventRow, latest: ReadonlyMap<string, Choice>) => {
  const data = JSON.parse(event.data)

  if (event.type === "session.created.1")
    return { harness: "", runtime: "", ...data, ...latest.get(event.aggregate), machine: "" }

  return event.type === "process.ended.1" && data.reason === "move" ? { ...data, reason: "handoff" } : undefined
}

const rewriteLedger = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const events = yield* tx<EventRow>`SELECT position, aggregate_id AS aggregate, type, data FROM event
      WHERE type IN ('session.created.1', 'process.started.1', 'process.ended.1') ORDER BY position`

    const latest = new Map<string, Choice>()

    for (const event of events)
      if (event.type === "process.started.1") latest.set(event.aggregate, choiceOf(JSON.parse(event.data)))

    for (const event of events) {
      const next = rewritten(event, latest)

      if (next !== undefined)
        yield* tx`UPDATE event SET data = ${JSON.stringify(next)} WHERE position = ${event.position}`
    }
  })

export const sessionChoiceMigration: Migration = {
  id: SESSION_CHOICE_MIGRATION_ID,
  up: (tx) =>
    Effect.gen(function* () {
      yield* tx`ALTER TABLE session ADD COLUMN harness TEXT NOT NULL DEFAULT ''`
      yield* tx`ALTER TABLE session ADD COLUMN provider TEXT`
      yield* tx`ALTER TABLE session ADD COLUMN model TEXT`
      yield* tx`ALTER TABLE session ADD COLUMN runtime TEXT NOT NULL DEFAULT ''`
      yield* tx`ALTER TABLE session ADD COLUMN machine TEXT NOT NULL DEFAULT ''`
      yield* tx`ALTER TABLE session ADD COLUMN start TEXT`
      yield* tx.unsafe(SESSION_WAITING_INDEX)
      yield* tx`UPDATE session SET (harness, provider, model, runtime) = (SELECT p.harness, p.provider, p.model, p.runtime
        FROM process p WHERE p.session_id = session.id ORDER BY p.id DESC LIMIT 1)
        WHERE EXISTS (SELECT 1 FROM process p WHERE p.session_id = session.id)`
      yield* tx`UPDATE process SET end_reason = 'handoff' WHERE end_reason = 'move'`
      yield* rewriteLedger(tx)
    }),
}
