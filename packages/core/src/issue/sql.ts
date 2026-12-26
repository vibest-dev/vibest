import { Issue } from "@vibest/schema/issue"
import type { PageRequest } from "@vibest/schema/page"
import { Session } from "@vibest/schema/session"
import { Effect, Schema } from "effect"
import type { SqlClient } from "effect/sql"

import { pageAfter, pageLimit } from "../database/page.ts"

type IssueRow = {
  readonly id: string
  readonly projectId: string
  readonly number: number
  readonly title: string
  readonly status: string
  readonly sessions: string
  readonly artifacts: string
  readonly createdAt: number
  readonly updatedAt: number
}

const ID_REF = /^iss_[0-9A-Za-z]{1,26}$/

const decodeInfoSync = Schema.decodeUnknownSync(Issue.Info)

const Member = Schema.Union([
  Session.Ref,
  Schema.Struct({ unresolved: Schema.Struct({ name: Schema.optionalKey(Schema.String), sessionId: Schema.String }) }),
])

export const readMembers = Schema.decodeSync(Schema.fromJsonString(Schema.Array(Member)))
export const isRef = (member: typeof Member.Type): member is Session.Ref => "environmentId" in member

export const contains = (refs: readonly Session.Ref[], ref: Session.Ref) =>
  refs.some((r) => r.environmentId === ref.environmentId && r.sessionId === ref.sessionId)

const EMPTY_SESSIONS: ReadonlyArray<Session.Ref> = []
const EMPTY_ARTIFACTS: ReadonlyArray<string> = []

const toInfoSync = ({ id, ...row }: IssueRow): Issue.Info =>
  decodeInfoSync({
    issueId: id,
    ...row,
    sessions: row.sessions === "[]" ? EMPTY_SESSIONS : readMembers(row.sessions).filter(isRef),
    artifacts: row.artifacts === "[]" ? EMPTY_ARTIFACTS : JSON.parse(row.artifacts),
  })

const toInfo = (row: IssueRow) => Effect.sync(() => toInfoSync(row))

export const issueSql = (sql: SqlClient.SqlClient) => {
  const select = sql`SELECT id, project_id, number, title, status, sessions, artifacts, created_at, updated_at FROM issue`

  const resolve = (projectId: string | undefined, ref: string) =>
    Effect.gen(function* () {
      const number = Issue.NUMBER_REF.exec(ref)?.[1]

      if (number !== undefined && projectId !== undefined) {
        const [row] =
          yield* sql<IssueRow>`${select} WHERE project_id = ${projectId} AND number = ${Number(number)}`.pipe(
            Effect.orDie,
          )

        return row === undefined ? yield* new Issue.IssueNotFound({ issueId: ref }) : row
      }

      if (!ID_REF.test(ref)) return yield* new Issue.IssueNotFound({ issueId: ref })

      const rows = yield* sql<IssueRow>`${select} WHERE id >= ${ref} AND id < ${`${ref}~`}
        ${projectId === undefined ? sql`` : sql`AND project_id = ${projectId}`} ORDER BY id LIMIT 11`.pipe(Effect.orDie)

      if (rows.length === 0) return yield* new Issue.IssueNotFound({ issueId: ref })

      if (rows.length > 1) return yield* new Issue.AmbiguousIssue({ prefix: ref, matches: rows.map((row) => row.id) })

      return rows[0]!
    })

  return {
    resolve: (projectId: string | undefined, ref: string) => resolve(projectId, ref).pipe(Effect.flatMap(toInfo)),

    nextNumber: (projectId: string) =>
      sql<{
        number: number
      }>`SELECT coalesce(max(number), 0) + 1 AS number FROM issue WHERE project_id = ${projectId}`.pipe(
        Effect.map((rows) => rows[0]!.number),
        Effect.orDie,
      ),

    byId: (id: string) =>
      sql<IssueRow>`${select} WHERE id = ${id}`.pipe(
        Effect.orDie,
        Effect.flatMap((rows) => toInfo(rows[0]!)),
      ),

    statesOf: (sessionIds: ReadonlyArray<string>) =>
      sessionIds.length === 0
        ? Effect.succeed([])
        : sql<{
            session: string
            status: Issue.Status
            updatedAt: number
          }>`SELECT j.value ->> 'sessionId' AS session, i.status, i.updated_at FROM issue i, json_each(i.sessions) j
            WHERE i.sessions != '[]' AND j.value ->> 'environmentId' = (SELECT value FROM kv WHERE key = 'environment_id') AND j.value ->> 'sessionId' IN (SELECT value FROM json_each(${JSON.stringify(sessionIds)}))`.pipe(
            Effect.orDie,
          ),

    list: (projectId: string | undefined, status?: Issue.Status, page?: PageRequest) =>
      sql<IssueRow>`${select} WHERE ${sql.and([
        ...(projectId === undefined ? [] : [sql`project_id = ${projectId}`]),
        ...(status === undefined ? [] : [sql`status = ${status}`]),
        ...pageAfter(sql, page, "project_id", "number"),
      ])} ORDER BY project_id, number ${pageLimit(sql, page)}`.pipe(
        Effect.orDie,
        Effect.map((rows) => rows.map(toInfoSync)),
      ),
  }
}
