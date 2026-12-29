import { Remote } from "@vibest/core/environment/remote"
import { Project } from "@vibest/core/project"
import { ProjectArchive } from "@vibest/core/project/archive"
import { createProject } from "@vibest/core/project/create"
import { moveProjectHere } from "@vibest/core/project/identity"
import { type InspectedRepositories, projectInfo, projectInfos } from "@vibest/core/project/info"
import { ProjectStore } from "@vibest/core/project/store"
import { ProjectSuggestions } from "@vibest/core/project/suggestions"
import { Git } from "@vibest/core/worktree/git"
import { WorktreeLocation } from "@vibest/core/worktree/location"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { PROJECT_HEADER } from "@vibest/schema/headers"
import { type ProjectId, ProjectPrefix } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { pageReply, pageRequest } from "@vibest/schema/page"
import { ProjectNotFound } from "@vibest/schema/project"
import { NotInRepository, ProjectMoveRefused } from "@vibest/schema/session"
import { Effect, FileSystem, Path, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const ProjectHandler = HttpApiBuilder.group(VibestApi, "server.project", (handlers) =>
  Effect.gen(function* () {
    const {
      project: scope,
      folderAt,
      openAt,
      knownAt,
      inNoProject,
      ownProject,
      inOwnProject,
      userOnly,
    } = yield* CallerChecks.Service

    const projectStore = yield* ProjectStore.Service
    const project = yield* Project.Service
    const suggestions = yield* ProjectSuggestions.Service
    const remote = yield* Remote.Service
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const git = yield* Git.Service
    const layout = yield* Layout
    const location = yield* WorktreeLocation.Service
    const archives = yield* ProjectArchive.Service
    const infos = projectInfos(project, projectStore)
    const info = projectInfo(project, projectStore)

    const infoOf = (id: ProjectId, inspected?: InspectedRepositories) =>
      Effect.flatMap(projectStore.projectRow(id), (row) =>
        row === undefined ? Effect.map(infos([]), ([found]) => found!) : info(row, inspected),
      )

    const byId = (ref: string) =>
      Effect.gen(function* () {
        if (!ProjectPrefix.test(ref)) return yield* new ProjectNotFound({ projectId: ref })

        const found = (yield* projectStore.listProjects({ includeArchived: true })).filter((row) =>
          row.id.startsWith(ref),
        )

        if (found.length === 0) return yield* new ProjectNotFound({ projectId: ref })

        if (found.length > 1)
          return yield* new Forbidden({
            method: "project",
            message: `${ref} matches several projects: ${found.map((row) => row.id).join(", ")}; give more of the id`,
          })

        return found[0]!
      })

    const withProjectPlatform = <A, E>(
      effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Git.Service | Layout | WorktreeLocation.Service>,
    ) =>
      effect.pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(Git.Service, git),
        Effect.provideService(Layout, layout),
        Effect.provideService(WorktreeLocation.Service, location),
      )

    return handlers
      .handle("project.add", ({ payload: { directory } }) =>
        Effect.gen(function* () {
          const opened = yield* openAt(directory)
          yield* projectStore.setArchived(opened.id, false)

          return yield* infoOf(opened.id, opened.inspected)
        }),
      )
      .handle("project.move", ({ payload: { from, to } }) =>
        Effect.gen(function* () {
          const caller = yield* Caller

          const here = yield* folderAt(to).pipe(
            Effect.catchTag("ProjectFolderRefused", (e) => Effect.fail(new ProjectMoveRefused({ message: e.message }))),
          )

          const moved = yield* withProjectPlatform(
            moveProjectHere(projectStore, here, from, (id) =>
              Effect.provideService(inOwnProject("project.move", id), Caller, caller),
            ),
          )

          return {
            projectId: moved.id,
            from: moved.from,
            to: moved.directory,
            repaired: moved.repaired,
            manual: moved.manual,
          }
        }),
      )
      .handle("project.archive", ({ params, payload }) =>
        Effect.gen(function* () {
          const target = yield* byId(params.projectId)
          yield* inOwnProject("project.archive", target.id)

          return yield* archives.archive(target.id, { force: payload.force })
        }),
      )
      .handle("project.locate", ({ query: { directory } }) =>
        Effect.flatMap(knownAt(directory), (found) =>
          found === undefined
            ? Effect.flatMap(inNoProject(directory), (words) => new NotInRepository({ path: directory, ...words }))
            : infoOf(found.id, found.inspected),
        ),
      )
      .handle("project.list", ({ query }) =>
        Effect.gen(function* () {
          const page = yield* pageRequest(query)
          const own = yield* ownProject

          if (own !== undefined) {
            const row = own === null ? undefined : yield* projectStore.projectRow(own)
            const shown = row !== undefined && (query.archived === true || row.archivedAt === null)

            return pageReply({ data: yield* infos(shown ? [row] : []) })
          }

          const listed = yield* projectStore.pageProjects(query.archived === true, page)

          return pageReply({ ...listed, data: yield* infos(listed.data) })
        }),
      )
      .handle("project.suggestion.list", () =>
        userOnly("project.suggestion.list").pipe(
          Effect.andThen(suggestions.list()),
          Effect.map((data) => pageReply({ data })),
        ),
      )
      .handle("project.create", ({ payload: { directory, repositories } }) =>
        Effect.gen(function* () {
          const created = yield* withProjectPlatform(createProject(directory, repositories))

          return {
            directory: created.directory,
            folders: created.folders.map((folder) => ({
              name: folder.name,
              source: folder.source,
              path: folder.path,
              branch: folder.branch,
              uncommitted: [...folder.uncommitted],
              ...(folder.url !== undefined && { url: folder.url }),
            })),
          }
        }),
      )
      .handle("project.current", () =>
        Effect.gen(function* () {
          const caller = yield* Caller

          if (!Predicate.isTagged(caller, "Remote"))
            return yield* scope("project.current").pipe(Effect.flatMap(project.folder))

          if (caller.projectId === undefined)
            return yield* new Forbidden({
              method: "project.current",
              message: `project.current acts on a project: send ${PROJECT_HEADER}`,
            })

          if ((yield* projectStore.projectDirectory(caller.projectId)) === undefined)
            return yield* new ProjectNotFound({ projectId: caller.projectId })

          return yield* project.folder({ id: caller.projectId })
        }),
      )
      .handle("project.search", ({ query }) =>
        scope("project.search").pipe(
          Effect.flatMap((s) => project.search(s, query)),
          Effect.map((data) => pageReply({ data })),
        ),
      )
      .handle("project.clone", ({ payload: { url, directory } }) => Effect.succeed(remote.clone({ url, directory })))
  }),
)
