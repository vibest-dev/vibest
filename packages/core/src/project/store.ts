import { type PageRequest, pageOf } from "@vibest/schema/page"
import { Project } from "@vibest/schema/project"
import { ProjectEvent } from "@vibest/schema/project-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer } from "effect"

import { Bus, SessionChanged } from "../bus.ts"
import { Database } from "../database/database.ts"
import { type RepositoryRow } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { identifierSequence } from "../identifier.ts"
import { Projectors } from "../reactor.ts"
import { projectsFrom, type StoredProjectRow } from "./info.ts"
import { projectSql, repositoriesOf, unarchive } from "./sql.ts"

export * as ProjectStore from "./store.ts"

type StoredProject = { readonly id: string; readonly directory: string; readonly archivedAt: number | null }

const projectFrom = (row: StoredProject) => ({ ...row, id: Project.Id.make(row.id) })

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service
  const { publish, transaction: tx } = yield* Bus.Service
  const { changedRepositories } = projectSql(sql)
  const nextId = yield* identifierSequence("ascending")

  return {
    projectAt: Effect.fn("ProjectStore.projectAt")((root: string) =>
      sql<StoredProject>`SELECT id, directory, archived_at
        FROM project WHERE directory = ${root}
        UNION ALL SELECT p.id, p.directory, p.archived_at FROM project_repository r JOIN project p ON p.id = r.project_id
          WHERE r.path = ${root} LIMIT 1`.pipe(
        Effect.map(([row]) => (row === undefined ? undefined : projectFrom(row))),
        Effect.orDie,
      ),
    ),

    projectAround: Effect.fn("ProjectStore.projectAround")((directory: string) =>
      sql<StoredProject>`SELECT id, directory, archived_at FROM project
        WHERE directory = ${directory}
          OR (archived_at IS NULL AND substr(${directory}, 1, length(directory) + 1) = directory || '/')
        ORDER BY length(directory) DESC LIMIT 1`.pipe(
        Effect.map(([row]) => (row === undefined ? undefined : projectFrom(row))),
        Effect.orDie,
      ),
    ),

    createProject: Effect.fn("ProjectStore.createProject")(
      (directory: string, repositories: ReadonlyArray<RepositoryRow>) =>
        Effect.gen(function* () {
          const fresh = Project.Id.make(`prj_${yield* nextId(yield* Clock.currentTimeMillis)}`)

          return yield* tx(
            Effect.gen(function* () {
              const [existing] = yield* sql<{ id: string }>`SELECT id FROM project WHERE directory = ${directory}`

              if (existing !== undefined) {
                const changed = yield* changedRepositories(existing.id, repositories)

                if (changed.length > 0)
                  yield* publish(ProjectEvent.RepositoriesChanged, { projectId: existing.id, repositories: changed })
              } else {
                yield* publish(ProjectEvent.Created, {
                  projectId: fresh,
                  ...(directory && { directory }),
                  repositories: repositoriesOf(repositories),
                })
              }

              const [row] = yield* sql<{ id: string }>`SELECT id FROM project WHERE directory = ${directory}`

              return Project.Id.make(row!.id)
            }),
          )
        }).pipe(Effect.orDie),
    ),

    refreshRepositories: Effect.fn("ProjectStore.refreshRepositories")(
      (id: Project.Id, repositories: ReadonlyArray<RepositoryRow>) =>
        Effect.gen(function* () {
          if (repositories.length === 0 || (yield* changedRepositories(id, repositories)).length === 0) return

          yield* tx(
            Effect.gen(function* () {
              const changed = yield* changedRepositories(id, repositories)

              if (changed.length > 0)
                yield* publish(ProjectEvent.RepositoriesChanged, { projectId: id, repositories: changed })
            }),
          )
        }).pipe(Effect.orDie),
    ),

    moveProject: Effect.fn("ProjectStore.moveProject")(
      (id: Project.Id, to: string, repositories: ReadonlyArray<RepositoryRow>) =>
        tx(
          Effect.gen(function* () {
            const [row] = yield* sql<{ directory: string }>`SELECT directory FROM project WHERE id = ${id}`
            const from = row!.directory
            yield* publish(ProjectEvent.Moved, {
              projectId: id,
              from,
              to,
              repositories: repositoriesOf(repositories),
            })

            for (const session of yield* sql<{
              id: string
            }>`SELECT id FROM session WHERE project_id = ${id} AND ended_at IS NULL`)
              yield* publish(SessionChanged, { sessionId: session.id })

            return from
          }),
        ).pipe(Effect.orDie),
    ),

    listProjects: Effect.fn("ProjectStore.listProjects")((options: { readonly includeArchived?: boolean } = {}) =>
      sql<StoredProject>`SELECT id, directory, archived_at
        FROM project WHERE directory IS NOT NULL ${options.includeArchived === true ? sql`` : sql`AND archived_at IS NULL`}
        ORDER BY rowid`.pipe(
        Effect.map((rows) => rows.map(projectFrom)),
        Effect.orDie,
      ),
    ),

    pageProjects: Effect.fn("ProjectStore.pageProjects")((includeArchived: boolean, page: PageRequest) =>
      sql<StoredProjectRow>`SELECT id AS project_id, directory, archived_at
        FROM project WHERE directory IS NOT NULL ${includeArchived ? sql`` : sql`AND archived_at IS NULL`}
        ${page.after === undefined ? sql`` : sql`AND id > ${page.after[0]!}`}
        ORDER BY id LIMIT ${page.limit + 1}`.pipe(
        Effect.orDie,
        Effect.map((rows) => pageOf(projectsFrom(rows), page.limit, (row) => [row.projectId])),
      ),
    ),

    setArchived: Effect.fn("ProjectStore.setArchived")((projectId: Project.Id, archived: boolean) =>
      tx(
        archived
          ? Effect.gen(function* () {
              const [row] = yield* sql<{
                archivedAt: number | null
              }>`SELECT archived_at FROM project WHERE id = ${projectId}`

              if (row === undefined || row.archivedAt !== null) return
              yield* publish(ProjectEvent.Archived, { projectId })
            })
          : unarchive(sql, publish, projectId),
      ).pipe(Effect.orDie),
    ),

    activeProjects: Effect.fn("ProjectStore.activeProjects")((id?: Project.Id) =>
      sql<StoredProjectRow>`SELECT id AS project_id, directory, archived_at
          FROM project WHERE directory IS NOT NULL AND archived_at IS NULL ${id === undefined ? sql`` : sql`AND id = ${id}`}
          ORDER BY rowid`.pipe(Effect.map(projectsFrom), Effect.orDie),
    ),

    projectRow: Effect.fn("ProjectStore.projectRow")((id: Project.Id) =>
      sql<StoredProjectRow>`SELECT id AS project_id, directory, archived_at
          FROM project WHERE directory IS NOT NULL AND id = ${id}`.pipe(
        Effect.map((rows) => projectsFrom(rows)[0]),
        Effect.orDie,
      ),
    ),

    projectDirectory: Effect.fn("ProjectStore.projectDirectory")((id: string) =>
      sql<{ directory: string | null }>`SELECT directory FROM project WHERE id = ${id}`.pipe(
        Effect.map((rows) => rows[0]?.directory ?? undefined),
        Effect.orDie,
      ),
    ),

    projectRemote: Effect.fn("ProjectStore.projectRemote")((projectId: string) =>
      sql<{ path: string; url: string | null }>`SELECT path, url FROM project_repository
        WHERE project_id = ${projectId} ORDER BY path`.pipe(Effect.orDie),
    ),

    projectRepositories: Effect.fn("ProjectStore.projectRepositories")((projectIds: ReadonlyArray<string>) =>
      projectIds.length === 0
        ? Effect.succeed<
            ReadonlyArray<{ readonly projectId: string; readonly path: string; readonly url: string | null }>
          >([])
        : sql<{ projectId: string; path: string; url: string | null }>`SELECT project_id, path, url
            FROM project_repository WHERE ${sql.in("project_id", projectIds)} ORDER BY path`.pipe(Effect.orDie),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/ProjectStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Database.node, Bus.node, Projectors.node, PlatformNode.secureRandom],
})
