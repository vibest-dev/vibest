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

export const completeStep = (sql: SqlClient.SqlClient, id: string, output: string, now: number) =>
  sql`UPDATE workflow_step SET status = 'completed', output = ${output}, time_updated = ${now}
    WHERE id = ${id} AND status = 'running'`.pipe(Effect.asVoid)

export const newestStatus = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ status: Workflow.Status }>`SELECT status FROM workflow_step WHERE session_id = ${sessionId}
    ORDER BY time_created DESC, id DESC LIMIT 1`.pipe(Effect.map((rows) => rows[0]?.status))

export const taskMessages = (sql: SqlClient.SqlClient, sessionId: string) =>
  sql<{ id: number }>`SELECT m.id FROM inbox m JOIN workflow_step w ON w.id = m.request_id
    WHERE m.recipient_session_id = ${sessionId}`.pipe(Effect.map((rows) => new Set(rows.map((row) => row.id))))
