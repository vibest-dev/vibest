import { Automation } from "@vibest/schema/automation"
import type { Environment } from "@vibest/schema/environment"
import { SessionId } from "@vibest/schema/id"
import { Json } from "@vibest/schema/json"
import type { PageRequest } from "@vibest/schema/page"
import { Effect, Option, Schema } from "effect"
import type { SqlClient } from "effect/sql"

import { pageAfter, pageLimit } from "../database/page.ts"
import { SPILLED } from "../inbox/spill.ts"
import { typedByPerson } from "../inbox/sql.ts"

export interface AutomationRow {
  readonly id: string
  readonly projectId: string
  readonly environmentId: Environment.Id
  readonly actorType: Automation.Actor["type"]
  readonly actorSessionId: string | null
  readonly name: string
  readonly trigger: string
  readonly timeZone: string
  readonly action: string
  readonly target: string | null
  readonly agentSessionId: string | null
  readonly status: Automation.Status
  readonly nextDueAt: number | null
  readonly expiresAt: number | null
  readonly runCount: number
  readonly failures: number
  readonly lastRunAt: number | null
  readonly lastMessageId: string | null
  readonly lastOutcome: Automation.Outcome | null
  readonly lastOutput: string | null
  readonly retryAt: number | null
  readonly state: string | null
  readonly eventPosition: string | null
  readonly timeCreated: number
  readonly timeUpdated: number
}

export interface InsertAutomationRow {
  readonly id: Automation.ID
  readonly projectId: string
  readonly actor: Automation.Actor
  readonly name: string
  readonly trigger: Automation.Trigger
  readonly timeZone: string
  readonly action: Automation.StoredAction
  readonly target: Automation.Target | null
  readonly nextDueAt: number | null
  readonly expiresAt: number | null
  readonly eventPosition: Automation.EventPosition | null
  readonly timeCreated: number
  readonly timeUpdated: number
}

export interface Edit {
  readonly trigger: Automation.Trigger
  readonly timeZone: string
  readonly action: Automation.StoredAction
  readonly target: Automation.Target | null
  readonly agentSessionId: string | null
  readonly nextDueAt: number | null
  readonly failures: number
  readonly retryAt: number | null
}

export interface SettlePatch {
  readonly status?: Automation.Status | undefined
  readonly nextDueAt?: number | null | undefined
  readonly runCount?: number | undefined
  readonly failures?: number | undefined
  readonly lastRunAt?: number | null | undefined
  readonly lastMessageId?: string | null | undefined
  readonly lastOutcome?: Automation.Outcome | null | undefined
  readonly lastOutput?: string | null | undefined
  readonly retryAt?: number | null | undefined
  readonly state?: Schema.Json | null | undefined
  readonly eventPosition?: Automation.EventPosition | null | undefined
  readonly agentSessionId?: string | null | undefined
  readonly timeUpdated?: number | undefined
}

export interface SettleOptions {
  readonly evenIfPaused?: boolean | undefined
}

export interface ResumePatch {
  readonly status: "active" | "done"
  readonly nextDueAt: number | null
  readonly timeUpdated: number
}

const decodeTrigger = Schema.decodeUnknownSync(Automation.Trigger)
const decodeAction = Schema.decodeUnknownSync(Automation.StoredAction)
const decodeTarget = Schema.decodeUnknownOption(Schema.fromJsonString(Automation.Target), { onExcessProperty: "error" })
const decodeEventPosition = Schema.decodeUnknownOption(Automation.EventPosition)

const parseOptionalJson = (raw: string | null): Schema.Json | undefined =>
  raw === null ? undefined : Option.getOrUndefined(Json.parseJsonOption(raw))

export const parseEventPosition = (raw: string | null): Automation.EventPosition | null => {
  if (raw === null) return null

  return Option.getOrNull(Option.flatMap(Json.parseJsonOption(raw), decodeEventPosition))
}

export const toInfo = (row: AutomationRow): Automation.Info => {
  const state = parseOptionalJson(row.state)
  const target = row.target === null ? undefined : Option.getOrUndefined(decodeTarget(row.target))
  const eventPosition = parseEventPosition(row.eventPosition)

  return {
    automationId: Automation.ID.make(row.id),
    name: row.name,
    projectId: row.projectId,
    actor:
      row.actorType === "session" && row.actorSessionId !== null
        ? { type: "session", environmentId: row.environmentId, sessionId: SessionId.make(row.actorSessionId) }
        : { type: "user" },
    trigger: decodeTrigger(JSON.parse(row.trigger)),
    timeZone: row.timeZone,
    action: decodeAction(JSON.parse(row.action)),
    ...(target !== undefined ? { target } : row.target !== null && { invalidTarget: row.target }),
    ...(row.agentSessionId !== null && { agentSessionId: SessionId.make(row.agentSessionId) }),
    ...(row.expiresAt !== null && { expiresAt: row.expiresAt }),
    status: row.status,
    ...(row.nextDueAt !== null && { nextDueAt: row.nextDueAt }),
    runCount: row.runCount,
    failures: row.failures,
    ...(row.lastRunAt !== null && { lastRunAt: row.lastRunAt }),
    ...(row.lastOutcome !== null && { lastOutcome: row.lastOutcome }),
    ...(row.lastOutput !== null && { lastOutput: row.lastOutput }),
    ...(row.retryAt !== null && { retryAt: row.retryAt }),
    ...(state !== undefined && { state }),
    ...(eventPosition !== null && { eventPosition }),
    createdAt: row.timeCreated,
    updatedAt: row.timeUpdated,
  }
}

const encodeNullableJson = (value: Schema.Json | Automation.EventPosition | null | undefined) =>
  value === undefined || value === null ? value : JSON.stringify(value)

const settleColumns = ({ state, eventPosition, ...rest }: SettlePatch) =>
  Object.fromEntries(
    Object.entries({
      ...rest,
      state: encodeNullableJson(state),
      eventPosition: encodeNullableJson(eventPosition),
    }).filter(([, value]) => value !== undefined),
  )

export interface ListFilter {
  readonly projectId?: string | undefined
  readonly actorSessionId?: string | undefined
  readonly status?: Automation.Status | undefined
  readonly page?: PageRequest | undefined
}

const ownRunMessage = (sql: SqlClient.SqlClient, projectId: string, requestId: string) => {
  const planSuffix = `:${requestId}`

  return sql`(
    (m.run_project_id IS ${projectId} AND m.request_id IS ${requestId})
    OR (
      m.request_id IS NOT NULL
      AND substr(m.request_id, 1, 5) = 'plan:'
      AND length(m.request_id) > ${5 + planSuffix.length}
      AND substr(m.request_id, -${planSuffix.length}) = ${planSuffix}
    )
  )`
}

export const automationSql = (sql: SqlClient.SqlClient) => ({
  get: (id: string) =>
    sql<AutomationRow>`SELECT *, (SELECT value FROM kv WHERE key='environment_id') AS environment_id FROM automation WHERE id = ${id}`.pipe(
      Effect.map((r) => r[0]),
    ),

  list: (filter: ListFilter = {}) =>
    sql<AutomationRow>`SELECT *, (SELECT value FROM kv WHERE key='environment_id') AS environment_id FROM automation WHERE ${sql.and(
      [
        ...(filter.projectId === undefined ? [] : [sql`project_id = ${filter.projectId}`]),
        ...(filter.actorSessionId === undefined ? [] : [sql`actor_session_id = ${filter.actorSessionId}`]),
        ...(filter.status === undefined ? [] : [sql`status = ${filter.status}`]),
        ...pageAfter(sql, filter.page, "time_created", "id"),
      ],
    )} ORDER BY time_created ASC, id ASC ${pageLimit(sql, filter.page)}`,

  insert: ({ actor, ...row }: InsertAutomationRow) =>
    sql`INSERT INTO automation ${sql.insert({
      ...row,
      actorType: actor.type,
      actorSessionId: actor.type === "session" ? actor.sessionId : null,
      trigger: JSON.stringify(row.trigger),
      action: JSON.stringify(row.action),
      target: row.target === null ? null : JSON.stringify(row.target),
      eventPosition: encodeNullableJson(row.eventPosition),
    })}`.pipe(Effect.asVoid),

  settle: (row: Pick<AutomationRow, "id" | "runCount">, patch: SettlePatch, options?: SettleOptions) => {
    const columns = settleColumns(patch)

    if (Object.keys(columns).length === 0) return Effect.void

    const statusGuard = options?.evenIfPaused ? sql`status <> 'done'` : sql`status = 'active'`

    return sql`UPDATE automation SET ${sql.update(columns)}
      WHERE id = ${row.id} AND run_count = ${row.runCount} AND ${statusGuard}`.pipe(Effect.asVoid)
  },

  pause: (id: string, now: number) =>
    sql`UPDATE automation SET status = 'paused', time_updated = ${now} WHERE id = ${id} AND status = 'active'`.pipe(
      Effect.asVoid,
    ),

  resume: (id: string, patch: ResumePatch) =>
    sql`UPDATE automation
      SET status = ${patch.status},
          next_due_at = ${patch.nextDueAt},
          failures = 0,
          retry_at = NULL,
          time_updated = ${patch.timeUpdated}
      WHERE id = ${id} AND status = 'paused'`.pipe(Effect.asVoid),

  edit: (id: string, patch: Edit, now: number) =>
    sql`UPDATE automation
      SET trigger = ${JSON.stringify(patch.trigger)},
          time_zone = ${patch.timeZone},
          action = ${JSON.stringify(patch.action)},
          target = ${patch.target === null ? null : JSON.stringify(patch.target)},
          agent_session_id = ${patch.agentSessionId},
          next_due_at = ${patch.nextDueAt},
          failures = ${patch.failures},
          retry_at = ${patch.retryAt},
          time_updated = ${now}
      WHERE id = ${id} AND status <> 'done'`.pipe(Effect.asVoid),

  remove: (id: string) => sql`DELETE FROM automation WHERE id = ${id}`.pipe(Effect.asVoid),

  nextDue: () =>
    sql<{ at: number | null }>`SELECT MIN(
      CASE WHEN retry_at IS NOT NULL AND retry_at > next_due_at THEN retry_at ELSE next_due_at END
    ) AS at FROM automation WHERE status = 'active' AND next_due_at IS NOT NULL`.pipe(
      Effect.map((rows) => rows[0]?.at ?? undefined),
    ),

  dueAt: (now: number) =>
    sql<AutomationRow>`SELECT *, (SELECT value FROM kv WHERE key='environment_id') AS environment_id FROM automation
      WHERE status = 'active' AND next_due_at IS NOT NULL AND next_due_at <= ${now}
        AND (retry_at IS NULL OR retry_at <= ${now})
      ORDER BY next_due_at ASC, id ASC`,

  activeEvents: () =>
    sql<AutomationRow>`SELECT *, (SELECT value FROM kv WHERE key='environment_id') AS environment_id FROM automation WHERE status = 'active' AND next_due_at IS NULL ORDER BY time_created ASC, id ASC`,

  hasUnfinishedRun: (projectId: string, requestId: string) =>
    sql<{ found: number }>`SELECT 1 AS found FROM inbox m
      JOIN session s ON s.id = m.recipient_session_id AND s.ended_at IS NULL
      LEFT JOIN execution e ON e.session_id = m.recipient_session_id AND e.id = m.recipient_execution_id
      WHERE ((m.run_project_id = ${projectId} AND m.request_id = ${requestId}) OR m.request_id LIKE ${`plan:%:${requestId}`})
        AND (e.owner = 1 OR (m.recipient_execution_id IS NULL AND m.status IN ('pending', 'delivering')))
      LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0)),

  hasPendingInboxMessage: (sessionId: string, requestId: string, actor: Automation.Actor) =>
    sql<{ found: number }>`SELECT 1 AS found FROM inbox
      WHERE recipient_session_id = ${sessionId} AND request_id = ${requestId} AND run_project_id IS NULL AND status = 'pending'
        AND sender_type=${actor.type} ${actor.type === "session" ? sql`AND source_environment_id=${actor.environmentId} AND sender_session_id=${actor.sessionId}` : sql``}
      LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0)),

  isSessionBusy: (sessionId: string) =>
    sql<{ found: number }>`SELECT 1 AS found FROM session s
      WHERE s.id = ${sessionId} AND s.ended_at IS NULL AND (
        EXISTS (SELECT 1 FROM execution e WHERE e.session_id = s.id AND e.owner = 1)
        OR EXISTS (SELECT 1 FROM inbox m WHERE m.recipient_session_id = s.id AND m.status IN ('pending', 'delivering'))
      )
      LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0)),

  keptSessions: (sessionIds: ReadonlyArray<string>) =>
    sessionIds.length === 0
      ? Effect.succeed(new Set<string>())
      : sql<{ agentSessionId: string }>`SELECT DISTINCT agent_session_id FROM automation
          WHERE status <> 'done' AND agent_session_id IN (SELECT value FROM json_each(${JSON.stringify(sessionIds)}))`.pipe(
          Effect.map((rows) => new Set(rows.map((row) => row.agentSessionId))),
        ),

  previousRunSession: (projectId: string, requestId: string) =>
    sql<{ sessionId: string }>`SELECT recipient_session_id AS session_id FROM inbox
      WHERE run_project_id = ${projectId} AND request_id = ${requestId}
      LIMIT 1`.pipe(Effect.map((rows) => (rows[0] === undefined ? undefined : SessionId.make(rows[0].sessionId)))),

  ownRunMessageCount: (projectId: string, sessionId: string, requestId: string) =>
    sql<{ count: number }>`SELECT count(*) AS count FROM inbox m
      WHERE m.recipient_session_id = ${sessionId} AND ${ownRunMessage(sql, projectId, requestId)}`.pipe(
      Effect.map((rows) => rows[0]?.count ?? 0),
    ),

  isPreviousRunRetained: (projectId: string, sessionId: string, requestId: string) =>
    sql<{ found: number }>`SELECT 1 AS found FROM session s
      WHERE s.id = ${sessionId} AND s.ended_at IS NULL AND (
        EXISTS (SELECT 1 FROM execution e WHERE e.session_id = s.id AND e.owner = 1)
        OR EXISTS (SELECT 1 FROM inbox m WHERE m.recipient_session_id = s.id AND m.status IN ('pending', 'delivering'))
        OR EXISTS (SELECT 1 FROM attention a WHERE a.session_id = s.id AND a.resolved_at IS NULL)
        OR EXISTS (
          SELECT 1 FROM issue i, json_each(i.sessions) j
          WHERE i.status NOT IN ('done', 'canceled')
            AND j.value ->> 'environmentId' = (SELECT value FROM kv WHERE key = 'environment_id')
            AND j.value ->> 'sessionId' = s.id
        )
        OR EXISTS (SELECT 1 FROM workflow_step w WHERE w.session_id = s.id AND w.status = 'running')
        OR EXISTS (
          SELECT 1 FROM inbox m
          WHERE m.recipient_session_id = s.id AND NOT ${ownRunMessage(sql, projectId, requestId)}
        )
        OR EXISTS (
          SELECT 1 FROM execution e
          WHERE e.session_id = s.id AND (
            (${typedByPerson(sql)} AND instr(e.typed, ${SPILLED}) = 0)
            OR (
              e.typed IS NULL
              AND e.started_at IS NOT NULL
              AND NOT EXISTS (
                SELECT 1 FROM inbox m
                WHERE m.recipient_session_id = e.session_id AND m.recipient_execution_id = e.id
              )
            )
          )
        )
      )
      LIMIT 1`.pipe(Effect.map((rows) => rows.length > 0)),
})
