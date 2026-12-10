import { Project } from "@vibest/schema/project"
import { Effect } from "effect"

import type { Interface as Projects } from "../project.ts"
import type { ProjectStore } from "./store.ts"

export interface ProjectRow {
  readonly projectId: string
  readonly directory: string
  readonly archivedAt: number | null
}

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

export const onMachine = (info: Project.Info, machine: string): Project.Info => ({ ...info, machine })
