import { Environment } from "@vibest/schema/environment"
import { Project } from "@vibest/schema/project"
import { Effect, Schema } from "effect"

import type { Interface as Projects, RecordedRepository } from "../project.ts"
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
    Effect.gen(function* () {
      if (rows.length === 0) return []

      const byProject = new Map<string, Array<RecordedRepository>>()

      for (const repo of yield* projectStore.projectRepositories(rows.map((row) => row.projectId))) {
        const list = byProject.get(repo.projectId)

        if (list === undefined) byProject.set(repo.projectId, [{ path: repo.path, url: repo.url }])
        else list.push({ path: repo.path, url: repo.url })
      }

      return yield* Effect.forEach(
        rows,
        (row) =>
          Effect.map(projects.repositories(byProject.get(row.projectId) ?? []), (repositories): Project.Info => ({
            ...row,
            repositories: [...repositories],
          })),
        { concurrency: 8 },
      )
    })

export const onEnvironment = (info: Project.Info, environmentId: Environment.Id): Project.Info => ({
  ...info,
  environmentId,
})
