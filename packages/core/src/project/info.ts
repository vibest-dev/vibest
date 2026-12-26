import { Environment } from "@vibest/schema/environment"
import { Project } from "@vibest/schema/project"
import { Effect, Schema } from "effect"

import type { Interface as Projects, RecordedRepository } from "../project.ts"
import { GIT_CONCURRENCY } from "../worktree/git.ts"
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

export interface InspectedRepositories {
  readonly root: string
  readonly repositories: ReadonlyArray<RecordedRepository>
}

export const projectInfo =
  (projects: Projects, projectStore: ProjectStore.Interface) => (row: ProjectRow, inspected?: InspectedRepositories) =>
    Effect.gen(function* () {
      const matched = inspected?.root === row.directory ? inspected.repositories : undefined

      const repositories =
        matched !== undefined && matched.length > 0
          ? yield* projects.repositoryIdentities(matched)
          : yield* projects.repositories(
              matched === undefined ? row.directory : null,
              yield* projectStore.projectRemote(row.projectId),
            )

      return {
        projectId: row.projectId,
        directory: row.directory,
        archivedAt: row.archivedAt,
        repositories: [...repositories],
      } satisfies Project.Info
    })

export const projectInfos =
  (projects: Projects, projectStore: ProjectStore.Interface) => (rows: ReadonlyArray<ProjectRow>) => {
    const one = projectInfo(projects, projectStore)

    return Effect.forEach(rows, (row) => one(row), { concurrency: GIT_CONCURRENCY })
  }

export const onEnvironment = (info: Project.Info, environmentId: Environment.Id): Project.Info => ({
  ...info,
  environmentId,
})
