import { Environment } from "@vibest/schema/environment"
import { Project } from "@vibest/schema/project"
import { Effect, Schema } from "effect"

import type { Interface as Projects } from "../project.ts"
import type { ProjectStore } from "./store.ts"

export type StoredProjectRow = {
  readonly projectId: string
  readonly directory: string
  readonly archivedAt: number | null
}

export const ProjectRow = Schema.Struct({
  projectId: Project.Info.fields.projectId,
  directory: Project.Info.fields.directory,
  archivedAt: Project.Info.fields.archivedAt,
})

export type ProjectRow = typeof ProjectRow.Type

const decodeProjectRows = Schema.decodeUnknownSync(Schema.Array(ProjectRow))

export const projectsFrom = (rows: ReadonlyArray<StoredProjectRow>) => decodeProjectRows(rows)

export const projectInfos =
  (projects: Projects, projectStore: ProjectStore.Interface) => (rows: ReadonlyArray<ProjectRow>) =>
    Effect.forEach(
      rows,
      (row) =>
        Effect.gen(function* () {
          const repositories = yield* projects.repositories(
            row.directory,
            yield* projectStore.projectRemote(row.projectId),
          )

          return {
            projectId: row.projectId,
            directory: row.directory,
            archivedAt: row.archivedAt,
            repositories: [...repositories],
          } satisfies Project.Info
        }),
      { concurrency: 8 },
    )

export const onEnvironment = (info: Project.Info, environmentId: Environment.Id): Project.Info => ({
  ...info,
  environmentId,
})
