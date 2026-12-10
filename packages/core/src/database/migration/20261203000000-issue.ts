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
  up: (tx) =>
    Effect.gen(function* () {
      yield* tx`DROP INDEX task_board`
      yield* tx`DROP INDEX attention_task_open`
      yield* tx`ALTER TABLE task RENAME TO issue`
      yield* tx`ALTER TABLE attention RENAME COLUMN task_id TO issue_id`
      yield* tx`CREATE INDEX issue_board ON issue (project_id, status, number)`
      yield* tx`CREATE INDEX attention_issue_open ON attention (issue_id)
        WHERE resolved_at IS NULL AND issue_id IS NOT NULL`
      yield* rewriteEvents(tx)
      yield* tx`UPDATE issue SET id = 'iss_' || substr(id, 5)`
      yield* tx`UPDATE attention SET issue_id = 'iss_' || substr(issue_id, 5) WHERE issue_id IS NOT NULL`
    }),
}
