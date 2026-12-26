import { Attention } from "@vibest/schema/attention"
import { type Actor } from "@vibest/schema/event"
import { Identifier } from "@vibest/schema/identifier"
import { type Issue } from "@vibest/schema/issue"
import type { PageRequest } from "@vibest/schema/page"
import { ProjectEvent } from "@vibest/schema/project-event"
import { Session } from "@vibest/schema/session"
import { Clock, Effect, Schema } from "effect"
import type { SecureRandom } from "effect/crypto"
import type { SqlClient, Statement } from "effect/sql"

import { type Bus, SessionChanged } from "../bus.ts"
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

const decodeInfoSync = Schema.decodeUnknownSync(Attention.Info)

const toInfoSync = ({ id, uiType, uiSource, ...row }: AttentionRow): Attention.Info =>
  decodeInfoSync({ attentionId: id, ...row, ui: uiType === null ? null : { type: uiType, source: uiSource } })

const toInfo = (row: AttentionRow) => Effect.sync(() => toInfoSync(row))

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
      Effect.map((rows) => rows.map(toInfoSync)),
    ),
})

const countAt = (sql: SqlClient.SqlClient, at: number) =>
  sql<{ minted: number }>`SELECT count(*) AS minted FROM attention
    WHERE id >= ${`att_${Identifier.encode(false, at, 0, "")}`} AND id < ${`att_${Identifier.encode(false, at + 1, 0, "")}`}`

export const openAttention = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  random: SecureRandom.SecureRandom["Service"],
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
    const [row] = yield* countAt(sql, at)
    const suffix = Identifier.suffixOf(yield* random.randomBytes(Identifier.SUFFIX_LENGTH))
    const attentionId = Attention.ID.make(`att_${Identifier.encode(false, at, row!.minted + 1, suffix)}`)
    yield* publish(
      ProjectEvent.AttentionOpened,
      {
        projectId: input.projectId,
        attentionId,
        ...(input.sessionId !== undefined && { sessionId: Session.Id.make(input.sessionId) }),
        ...issue,
        summary: input.summary,
        ...ui,
        actor: input.actor,
      },
      { at },
    )

    if (input.sessionId !== undefined) yield* publish(SessionChanged, { sessionId: input.sessionId })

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
    const rows = yield* sql<Ended>`SELECT id, project_id, session_id, summary FROM attention
      WHERE resolved_at IS NULL AND ${where} ORDER BY id`

    for (const row of rows) {
      yield* publish(ProjectEvent.AttentionResolved, {
        projectId: row.projectId,
        attentionId: Attention.ID.make(row.id),
        reason,
        actor,
      })

      if (row.sessionId !== null) yield* publish(SessionChanged, { sessionId: row.sessionId })
    }

    return rows
  })

export type Ended = {
  readonly id: string
  readonly projectId: string
  readonly sessionId: string | null
  readonly summary: string
}

export const openOrphanAttention = (
  sql: SqlClient.SqlClient,
  publish: Bus.Interface["publish"],
  random: SecureRandom.SecureRandom["Service"],
  sessionId: string,
  summary: string,
) =>
  Effect.gen(function* () {
    const [session] = yield* sql<{ projectId: string; parentSessionId: string | null }>`SELECT project_id,
      parent_session_id FROM session WHERE id = ${sessionId}`

    if (session === undefined || session.parentSessionId === null) return

    const [open] = yield* sql<{ id: string; summary: string }>`SELECT id, summary FROM attention
      WHERE session_id = ${sessionId} AND resolved_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`

    if (open === undefined) {
      yield* openAttention(sql, publish, random, {
        projectId: session.projectId,
        sessionId,
        summary,
        actor: { type: "vibest" },
      })

      return
    }

    if (!open.summary.includes(summary))
      yield* publish(ProjectEvent.AttentionUpdated, {
        projectId: session.projectId,
        attentionId: Attention.ID.make(open.id),
        summary: `${open.summary}\n\n${summary}`,
        actor: { type: "vibest" },
      })
  })
