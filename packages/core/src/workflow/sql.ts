import type { SessionId } from "@vibest/schema/id"
import type { InboxStatus } from "@vibest/schema/session"
import type { Workflow } from "@vibest/schema/workflow"
import { Effect } from "effect"
import type { SqlClient } from "effect/sql"

export interface OpenStep {
  readonly id: string
  readonly outputSchema: string | null
  readonly executionId: number | null
}

export const openStep = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<OpenStep>`SELECT w.id, w.output_schema, m.recipient_execution_id AS execution_id
    FROM workflow_step w
    JOIN inbox m ON m.recipient_session_id = w.session_id AND m.request_id = w.id
    WHERE w.session_id = ${sessionId} AND w.status = 'running' AND m.status <> 'pending'`.pipe(
    Effect.map((rows) => rows[0]),
  )

export const newestStep = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ status: Workflow.Status; timeUpdated: number }>`SELECT status, time_updated FROM workflow_step
    WHERE session_id = ${sessionId} ORDER BY time_created DESC, id DESC LIMIT 1`.pipe(Effect.map((rows) => rows[0]))

export const taskMessages = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ id: number }>`SELECT m.id FROM inbox m JOIN workflow_step w ON w.id = m.request_id
    WHERE m.recipient_session_id = ${sessionId}`.pipe(Effect.map((rows) => new Set(rows.map((row) => row.id))))

export interface RunRow {
  readonly id: string
  readonly creatorSessionId: SessionId
  readonly code: string
  readonly status: Workflow.Status
  readonly output: string | null
  readonly error: string | null
  readonly timeCreated: number
  readonly timeUpdated: number
}

export const insertRun = (
  sql: SqlClient.SqlClient,
  row: { readonly id: string; readonly creatorSessionId: string; readonly code: string },
  now: number,
) =>
  sql`INSERT INTO workflow_run (id, creator_session_id, code, status, time_created, time_updated)
    VALUES (${row.id}, ${row.creatorSessionId}, ${row.code}, 'running', ${now}, ${now})`.pipe(Effect.asVoid)

export interface End {
  readonly status: Exclude<Workflow.Status, "running">
  readonly output?: string
  readonly error?: string
}

export const endRun = (sql: SqlClient.SqlClient, id: string, { status, output, error }: End, now: number) =>
  Effect.gen(function* () {
    yield* sql`UPDATE workflow_run SET status = ${status}, output = ${output ?? null}, error = ${error ?? null},
      time_updated = ${now} WHERE id = ${id} AND status = 'running'`
    yield* sql`UPDATE workflow_step SET status = 'stopped', time_updated = ${now}
      WHERE workflow_run_id = ${id} AND status = 'running'`
  })

export interface NewStep {
  readonly id: string
  readonly workflowRunId: string
  readonly key: string
  readonly sessionId: string
  readonly outputSchema: string | null
}

export const insertStep = (sql: SqlClient.SqlClient, row: NewStep, now: number) =>
  sql`INSERT INTO workflow_step
      (id, workflow_run_id, key, session_id, output_schema, status, time_created, time_updated)
    VALUES (${row.id}, ${row.workflowRunId}, ${row.key}, ${row.sessionId}, ${row.outputSchema}, 'running', ${now}, ${now})`.pipe(
    Effect.asVoid,
  )

export const endStep = (
  sql: SqlClient.SqlClient,
  id: string,
  { status, output, error, unstarted }: End & { readonly unstarted?: true },
  now: number,
) =>
  sql`UPDATE workflow_step SET status = ${status}, output = ${output ?? null}, error = ${error ?? null},
      session_id = CASE WHEN ${unstarted ? 1 : 0} THEN NULL ELSE session_id END, time_updated = ${now}
    WHERE id = ${id} AND status = 'running'`.pipe(Effect.asVoid)

export interface KeyedStep {
  readonly id: string
  readonly sessionId: SessionId | null
  readonly status: Workflow.Status
  readonly output: string | null
  readonly error: string | null
  readonly sent: number
}

export const stepOf = (sql: SqlClient.SqlClient, run: string, key: string) =>
  sql<KeyedStep>`SELECT w.id, w.session_id, w.status, w.output, w.error,
      EXISTS (SELECT 1 FROM inbox m WHERE m.recipient_session_id = w.session_id AND m.request_id = w.id) AS sent
    FROM workflow_step w WHERE w.workflow_run_id = ${run} AND w.key = ${key}`.pipe(Effect.map((rows) => rows[0]))

export interface ListedStep {
  readonly id: string
  readonly sessionId: SessionId | null
  readonly title: string | null
  readonly task: string | null
  readonly status: Workflow.Status
  readonly output: string | null
  readonly error: string | null
  readonly timeCreated: number
  readonly timeUpdated: number
}

export const stepsOf = (sql: SqlClient.SqlClient, run: string, output = sql`w.output`) =>
  sql<ListedStep>`SELECT w.id, w.session_id, s.title, m.text AS task, w.status, ${output}, w.error,
      w.time_created, w.time_updated
    FROM workflow_step w
    LEFT JOIN session s ON s.id = w.session_id
    LEFT JOIN inbox m ON m.recipient_session_id = w.session_id AND m.request_id = w.id
    WHERE w.workflow_run_id = ${run} ORDER BY w.id`

export interface RunningStep {
  readonly id: string
  readonly timeCreated: number
  readonly messageId: number | null
  readonly messageStatus: InboxStatus | null
  readonly executionId: number | null
}

export const runningStep = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<RunningStep>`SELECT w.id, w.time_created, m.id AS message_id, m.status AS message_status,
      m.recipient_execution_id AS execution_id
    FROM workflow_step w
    LEFT JOIN inbox m ON m.recipient_session_id = w.session_id AND m.request_id = w.id
    WHERE w.session_id = ${sessionId} AND w.status = 'running'`.pipe(Effect.map((rows) => rows[0]))

export const runAbove = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ id: string }>`WITH RECURSIVE above (id) AS (
      SELECT ${sessionId}
      UNION
      SELECT s.parent_session_id FROM session s JOIN above ON s.id = above.id WHERE s.parent_session_id IS NOT NULL
    )
    SELECT w.workflow_run_id AS id FROM workflow_step w JOIN above ON above.id = w.session_id LIMIT 1`.pipe(
    Effect.map((rows) => rows[0]?.id),
  )
