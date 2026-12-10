import { Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Migration } from "../migration.ts"
import { ISSUE_MIGRATION_ID } from "../schema.sql.ts"

const OLD_TYPE = "project.task."

type EventRow = {
  readonly position: number
  readonly type: string
  readonly data: string
}

const renameFields = (data: string) =>
  data.replaceAll('"taskId":"tsk_', '"issueId":"iss_').replace('"reason":"task_closed"', '"reason":"issue_closed"')

const rewriteEvent = (event: EventRow) => {
  const type = event.type.startsWith(OLD_TYPE) ? `project.issue.${event.type.slice(OLD_TYPE.length)}` : event.type
  const fields = /^project\.(?:task|attention)\./.test(event.type) ? renameFields(event.data) : event.data

  return { type, data: fields }
}

const rewriteEvents = (tx: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    const events = yield* tx<EventRow>`SELECT position, type, data FROM event ORDER BY position`

    for (const event of events) {
      const next = rewriteEvent(event)

      if (next.type !== event.type || next.data !== event.data)
        yield* tx`UPDATE event SET type = ${next.type}, data = ${next.data} WHERE position = ${event.position}`
    }
  })

export const issueMigration: Migration = {
  id: ISSUE_MIGRATION_ID,
  up: rewriteEvents,
}
