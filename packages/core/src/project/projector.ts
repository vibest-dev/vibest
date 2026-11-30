import { type DurableEventOf } from "@vibest/schema/durable-event-manifest"
import { ProjectEvent } from "@vibest/schema/project-event"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { Bus } from "../bus.ts"

type Repositories = DurableEventOf<"project.created">["data"]["repositories"]

const putRepositories = (sql: SqlClient.SqlClient, projectId: string, repositories: Repositories) =>
  Effect.forEach(
    repositories,
    (r) => sql`INSERT INTO project_repository (project_id, path, remote_url) VALUES (${projectId}, ${r.path},
        ${r.remote ?? null})
      ON CONFLICT (path) DO UPDATE SET remote_url = excluded.remote_url WHERE project_id = excluded.project_id`,
    { discard: true },
  )

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sql = yield* SqlClient.SqlClient
    yield* bus.project(ProjectEvent.Created, (event) =>
      Effect.andThen(
        sql`INSERT INTO project (id, directory) VALUES (${event.data.projectId}, ${event.data.directory ?? null})`,
        putRepositories(sql, event.data.projectId, event.data.repositories),
      ),
    )
    yield* bus.project(ProjectEvent.Moved, (event) =>
      Effect.gen(function* () {
        const id = event.data.projectId
        const { from, to } = event.data
        yield* sql`UPDATE project SET directory = ${to} WHERE id = ${id}`
        yield* sql`DELETE FROM project_repository WHERE project_id = ${id}`
        yield* putRepositories(sql, id, event.data.repositories)
        yield* sql`UPDATE session SET directory = ${to} || substr(directory, length(${from}) + 1)
          WHERE project_id = ${id} AND (directory = ${from} OR substr(directory, 1, length(${from}) + 1) = ${`${from}/`})`
      }),
    )
    yield* bus.project(ProjectEvent.RepositoriesChanged, (event) =>
      putRepositories(sql, event.data.projectId, event.data.repositories),
    )
    yield* bus.project(
      ProjectEvent.Archived,
      (event) => sql`UPDATE project SET archived_at = ${event.created} WHERE id = ${event.data.projectId}`,
    )
    yield* bus.project(
      ProjectEvent.Unarchived,
      (event) => sql`UPDATE project SET archived_at = NULL WHERE id = ${event.data.projectId}`,
    )
  }),
)
