import { Attention } from "@vibest/schema/attention"
import { type Actor } from "@vibest/schema/event"
import { Identifier } from "@vibest/schema/identifier"
import { type Issue } from "@vibest/schema/issue"
import type { PageRequest } from "@vibest/schema/page"
import { ProjectEvent } from "@vibest/schema/project-event"
import { Clock, Effect, Schema } from "effect"
import type { SqlClient, Statement } from "effect/sql"

import type { Bus } from "../bus.ts"
import { pageAfter, pageLimit } from "../database/page.ts"

type AttentionRow = {
  readonly id: string
  readonly projectId: string
  readonly sessionId: string | null
  readonly issueId: string | null
  readonly summary: string
  readonly uiType: string | null
  readonly uiSource: string | null
  readonly createdAt: number
  readonly updatedAt: number
  readonly resolvedAt: number | null
}

const ID_REF = /^att_[0-9A-Za-z]{1,26}$/

const decodeInfo = Schema.decodeUnknownEffect(Attention.Info)

const toInfo = ({ id, uiType, uiSource, ...row }: AttentionRow) =>
  decodeInfo({ attentionId: id, ...row, ui: uiType === null ? null : { type: uiType, source: uiSource } }).pipe(
    Effect.orDie,
  )

const columns = (sql: SqlClient.SqlClient) =>
  sql`SELECT id, project_id, session_id, issue_id, summary, ui_type, ui_source, created_at, updated_at, resolved_at
    FROM attention`

export const attentionSql = (sql: SqlClient.SqlClient) => ({
  resolve: (projectId: string, ref: string) =>
    Effect.gen(function* () {
      if (!ID_REF.test(ref)) return yield* new Attention.AttentionNotFound({ attentionId: ref })

      const rows = yield* sql<AttentionRow>`${columns(sql)} WHERE project_id = ${projectId}
        AND id >= ${ref} AND id < ${`${ref}~`} ORDER BY id LIMIT 11`.pipe(Effect.orDie)

      if (rows.length === 0) return yield* new Attention.AttentionNotFound({ attentionId: ref })

      if (rows.length > 1)
        return yield* new Attention.AmbiguousAttention({ prefix: ref, matches: rows.map((row) => row.id) })

      return yield* toInfo(rows[0]!)
    }),

  byId: (id: string) =>
    sql<AttentionRow>`${columns(sql)} WHERE id = ${id}`.pipe(
      Effect.orDie,
      Effect.flatMap((rows) => toInfo(rows[0]!)),
    ),

  list: (projectId: string | undefined, all: boolean, page?: PageRequest) =>
    sql<AttentionRow>`${columns(sql)} WHERE ${sql.and([
      ...(projectId === undefined ? [] : [sql`project_id = ${projectId}`]),
      ...(all ? [] : [sql`resolved_at IS NULL`]),
      ...pageAfter(sql, page, "updated_at", "id", "<"),
    ])} ORDER BY updated_at DESC, id DESC ${pageLimit(sql, page)}`.pipe(
      Effect.orDie,
      Effect.flatMap((rows) => Effect.forEach(rows, toInfo)),
    ),
})

const nextId = (sql: SqlClient.SqlClient, at: number) =>
  sql<{ minted: number }>`SELECT count(*) AS minted FROM attention
    WHERE id >= ${`att_${Identifier.encode(false, at, 0, "")}`} AND id < ${`att_${Identifier.encode(false, at + 1, 0, "")}`}`.pipe(
    Effect.map(([row]) =>
      Attention.ID.make(`att_${Identifier.encode(false, at, row!.minted + 1, Identifier.randomSuffix())}`),
    ),
  )

export const openAttention = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  input: {
    readonly projectId: string
    readonly sessionId?: string | undefined
    readonly issueId?: Issue.ID | undefined
    readonly summary: string
    readonly ui?: Attention.UI | undefined
    readonly actor: Actor
  },
) =>
  Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis
    const issue = input.issueId === undefined ? {} : { issueId: input.issueId }
    const ui = input.ui === undefined ? {} : { ui: input.ui }

    const [open] =
      input.sessionId === undefined
        ? []
        : yield* sql<{ id: string }>`SELECT id FROM attention
            WHERE session_id = ${input.sessionId} AND resolved_at IS NULL LIMIT 1`

    if (open !== undefined) {
      const attentionId = Attention.ID.make(open.id)
      yield* publish(
        ProjectEvent.AttentionUpdated,
        { projectId: input.projectId, attentionId, ...issue, summary: input.summary, ...ui, actor: input.actor },
        { at },
      )

      return attentionId
    }

    const attentionId = yield* nextId(sql, at)
    yield* publish(
      ProjectEvent.AttentionOpened,
      {
        projectId: input.projectId,
        attentionId,
        ...(input.sessionId !== undefined && { sessionId: input.sessionId }),
        ...issue,
        summary: input.summary,
        ...ui,
        actor: input.actor,
      },
      { at },
    )

    return attentionId
  })

export const resolveOpenAttention = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  where: Statement.Fragment,
  reason: Attention.ResolveReason,
  actor: Actor,
) =>
  Effect.gen(function* () {
    const rows = yield* sql<{ id: string; projectId: string }>`SELECT id, project_id FROM attention
      WHERE resolved_at IS NULL AND ${where} ORDER BY id`

    for (const row of rows)
      yield* publish(ProjectEvent.AttentionResolved, {
        projectId: row.projectId,
        attentionId: Attention.ID.make(row.id),
        reason,
        actor,
      })

    return rows.map((row) => row.id)
  })

export const openOrphanAttention = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  sessionId: string,
  summary: string,
) =>
  Effect.gen(function* () {
    const [session] = yield* sql<{ projectId: string; parentSessionId: string | null }>`SELECT project_id,
      parent_session_id FROM session WHERE id = ${sessionId}`

    if (session === undefined || session.parentSessionId === null) return

    const [open] = yield* sql<{ summary: string; uiType: string | null; uiSource: string | null }>`SELECT summary,
      ui_type, ui_source FROM attention WHERE session_id = ${sessionId} AND resolved_at IS NULL LIMIT 1`

    const kept =
      open === undefined || open.summary.includes(summary)
        ? (open?.summary ?? summary)
        : `${open.summary}\n\n${summary}`

    yield* openAttention(sql, publish, {
      projectId: session.projectId,
      sessionId,
      summary: kept,
      ui: open?.uiType === "a2ui" && open.uiSource !== null ? { type: "a2ui", source: open.uiSource } : undefined,
      actor: { type: "vibest" },
    })
  })
