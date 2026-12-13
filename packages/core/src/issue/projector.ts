import { ProjectEvent } from "@vibest/schema/project-event"
import { Effect, Layer, Predicate } from "effect"
import { SqlClient } from "effect/sql"

import { Bus } from "../bus.ts"
import { historicalIssueSessions } from "../database/migration/environment-history.ts"
import { pinnedOwner } from "../database/rows.ts"
import { contains, isRef, readMembers } from "./sql.ts"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sql = yield* SqlClient.SqlClient

    for (const definition of [ProjectEvent.IssueCreated, ProjectEvent.HistoricalIssueCreated])
      yield* bus.project(definition, ({ created, data }) =>
        Effect.gen(function* () {
          const sessions = data.sessions.every(Predicate.isString)
            ? yield* historicalIssueSessions(sql, data.projectId, data.sessions, yield* pinnedOwner(sql))
            : data.sessions

          yield* sql`INSERT INTO issue (id, project_id, number, title, status, sessions, artifacts, created_at, updated_at)
        VALUES (${data.issueId}, ${data.projectId}, ${data.number}, ${data.title}, ${data.status},
          ${JSON.stringify(sessions)}, ${JSON.stringify(data.artifacts)}, ${created}, ${created})`
        }),
      )

    for (const definition of [ProjectEvent.IssueUpdated, ProjectEvent.HistoricalIssueUpdated])
      yield* bus.project(definition, ({ created, data }) =>
        Effect.gen(function* () {
          let sessions: string | null = null

          if ("sessions" in data)
            sessions = JSON.stringify(
              yield* historicalIssueSessions(sql, data.projectId, data.sessions, yield* pinnedOwner(sql)),
            )
          else if ("addSessions" in data || "removeSessions" in data) {
            const [row] = yield* sql<{ sessions: string }>`SELECT sessions FROM issue WHERE id=${data.issueId}`

            const kept = readMembers(row!.sessions).filter(
              (member) => !isRef(member) || !contains(data.removeSessions ?? [], member),
            )

            sessions = JSON.stringify([...kept, ...(data.addSessions ?? [])])
          }

          yield* sql`UPDATE issue SET title = coalesce(${data.title ?? null}, title),
          status = coalesce(${data.status ?? null}, status),sessions = coalesce(${sessions}, sessions),
          artifacts = coalesce(${data.artifacts === undefined ? null : JSON.stringify(data.artifacts)}, artifacts),
          updated_at = ${created} WHERE id = ${data.issueId}`
        }),
      )
  }),
)
