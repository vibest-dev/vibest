import { ProjectEvent } from "@vibest/schema/project-event"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { Bus } from "../bus.ts"

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sql = yield* SqlClient.SqlClient

    for (const definition of [ProjectEvent.AttentionOpened, ProjectEvent.HistoricalAttentionOpened])
      yield* bus.project(
        definition,
        ({ created, data }) =>
          sql`INSERT INTO attention (id, project_id, session_id, issue_id, summary, ui_type, ui_source, created_at, updated_at)
          VALUES (${data.attentionId}, ${data.projectId}, ${data.sessionId ?? null}, ${data.issueId ?? null},
            ${data.summary}, ${data.ui?.type ?? null}, ${data.ui?.source ?? null}, ${created}, ${created})`,
      )

    for (const definition of [ProjectEvent.AttentionUpdated, ProjectEvent.HistoricalAttentionUpdated])
      yield* bus.project(
        definition,
        ({ created, data }) =>
          sql`UPDATE attention SET summary = ${data.summary}, issue_id = coalesce(${data.issueId ?? null}, issue_id),
          updated_at = ${created}
          WHERE id = ${data.attentionId}`,
      )

    for (const definition of [ProjectEvent.AttentionResolved, ProjectEvent.HistoricalAttentionResolved])
      yield* bus.project(
        definition,
        ({ created, data }) =>
          sql`UPDATE attention SET resolved_at = ${created}, updated_at = ${created}, ui_type = NULL, ui_source = NULL
          WHERE id = ${data.attentionId}`,
      )
  }),
)
