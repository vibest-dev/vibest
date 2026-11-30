import { ProjectEvent } from "@vibest/schema/project-event"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { Bus } from "../bus.ts"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sql = yield* SqlClient.SqlClient
    yield* bus.project(
      ProjectEvent.TaskCreated,
      ({ created, data }) =>
        sql`INSERT INTO task (id, project_id, number, title, status, sessions, artifacts, created_at, updated_at)
        VALUES (${data.taskId}, ${data.projectId}, ${data.number}, ${data.title}, ${data.status},
          ${JSON.stringify(data.sessions)}, ${JSON.stringify(data.artifacts)}, ${created}, ${created})`,
    )
    yield* bus.project(
      ProjectEvent.TaskUpdated,
      ({ created, data }) =>
        sql`UPDATE task SET
          title = coalesce(${data.title ?? null}, title),
          status = coalesce(${data.status ?? null}, status),
          sessions = coalesce(${data.sessions === undefined ? null : JSON.stringify(data.sessions)}, sessions),
          artifacts = coalesce(${data.artifacts === undefined ? null : JSON.stringify(data.artifacts)}, artifacts),
          updated_at = ${created}
        WHERE id = ${data.taskId}`,
    )
  }),
)
