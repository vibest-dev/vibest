import { ProjectEvent } from "@vibest/schema/project-event"
import { Effect } from "effect"
import type { SqlClient } from "effect/sql"

import type { Bus } from "../bus.ts"
import type { RepositoryRow } from "../database/rows.ts"

export const unarchive = (sql: SqlClient.SqlClient, publish: Bus.Interface["publish"], projectId: string) =>
  Effect.gen(function* () {
    const [row] = yield* sql<{ archivedAt: number | null }>`SELECT archived_at FROM project WHERE id = ${projectId}`

    if (row === undefined || row.archivedAt === null) return
    yield* publish(ProjectEvent.Unarchived, { projectId })
  })

export const repositoriesOf = (repositories: ReadonlyArray<RepositoryRow>) =>
  repositories.map((r) => ({ path: r.path, ...(r.remote && { remote: r.remote }) }))

export const projectSql = (sql: SqlClient.SqlClient) => {
  const changedRepositories = (id: string, repositories: ReadonlyArray<RepositoryRow>) =>
    Effect.gen(function* () {
      const changed: Array<RepositoryRow> = []

      for (const r of repositories) {
        const [row] = yield* sql<{ projectId: string; remoteUrl: string | null }>`SELECT project_id, remote_url
          FROM project_repository WHERE path = ${r.path}`

        if (row === undefined || (row.projectId === id && row.remoteUrl !== (r.remote || null))) changed.push(r)
      }

      return repositoriesOf(changed)
    })

  return { changedRepositories }
}
