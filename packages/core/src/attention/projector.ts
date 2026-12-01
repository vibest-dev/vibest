import { ProjectEvent } from "@vibest/schema/project-event"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { Bus } from "../bus.ts"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sql = yield* SqlClient.SqlClient
    yield* bus.project(
      ProjectEvent.AttentionOpened,
      ({ created, data }) =>
        sql`INSERT INTO attention (id, project_id, session_id, task_id, summary, created_at, updated_at)
          VALUES (${data.attentionId}, ${data.projectId}, ${data.sessionId ?? null}, ${data.taskId ?? null},
            ${data.summary}, ${created}, ${created})`,
    )
    yield* bus.project(
      ProjectEvent.AttentionUpdated,
      ({ created, data }) =>
        sql`UPDATE attention SET summary = ${data.summary}, task_id = coalesce(${data.taskId ?? null}, task_id),
          updated_at = ${created} WHERE id = ${data.attentionId}`,
    )
    yield* bus.project(
      ProjectEvent.AttentionResolved,
      ({ created, data }) =>
        sql`UPDATE attention SET resolved_at = ${created}, updated_at = ${created} WHERE id = ${data.attentionId}`,
    )
  }),
)
