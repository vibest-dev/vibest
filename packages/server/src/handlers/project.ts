import { Project } from "@vibest/core/project"
import { ProjectArchive } from "@vibest/core/project/archive"
import { createProject } from "@vibest/core/project/create"
import { moveProjectHere } from "@vibest/core/project/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { Git } from "@vibest/core/worktree/git"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { REMOTE_PROJECT_HEADER } from "@vibest/protocol/protocol"
import { ProjectPrefix } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { pageReply, pageRequest } from "@vibest/schema/page"
import { ProjectNotFound } from "@vibest/schema/project"
import { Effect, FileSystem, Path, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Remote } from "../machine/remote.ts"
import * as CallerChecks from "./caller.ts"

export const ProjectHandler = HttpApiBuilder.group(VibestApi, "server.project", (handlers) =>
  Effect.gen(function* () {
    const { project: scope, userOnly, atProject, openAt, knownAt } = yield* CallerChecks.Service
    const projectStore = yield* ProjectStore.Service
    const project = yield* Project.Service
    const remote = yield* Remote.Service
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const git = yield* Git.Service
    const layout = yield* Layout
    const archives = yield* ProjectArchive.Service

    const byId = (ref: string) =>
      Effect.gen(function* () {
        if (!ProjectPrefix.test(ref)) return yield* new ProjectNotFound({ project: ref })

        const found = (yield* projectStore.listProjects({ includeArchived: true })).filter((row) =>
          row.id.startsWith(ref),
        )

        if (found.length === 0) return yield* new ProjectNotFound({ project: ref })

        if (found.length > 1)
          return yield* new Forbidden({
            method: "project",
            message: `${ref} matches several projects: ${found.map((row) => row.id).join(", ")}; give more of the id`,
          })

        return found[0]!
      })

    const withProjectPlatform = <A, E>(
      effect: Effect.Effect<A, E, FileSystem.FileSystem | Path.Path | Git.Service | Layout>,
    ) =>
      effect.pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(Git.Service, git),
        Effect.provideService(Layout, layout),
      )

    return handlers
      .handle("project.open", ({ payload: { directory } }) =>
        Effect.gen(function* () {
          const caller = yield* Caller

          if (!Predicate.isTagged(caller, "Remote")) yield* userOnly("project.open")
          const opened = yield* openAt(directory)
          yield* projectStore.setArchived(opened.id, false)

          return { projectId: opened.id, directory: opened.directory }
        }),
      )
      .handle("project.move", ({ payload: { from, directory } }) =>
        Effect.gen(function* () {
          const moved = yield* withProjectPlatform(moveProjectHere(projectStore, yield* atProject(directory), from))

          return {
            projectId: moved.id,
            directory: moved.directory,
            from: moved.from,
            repaired: moved.repaired,
            manual: moved.manual,
          }
        }),
      )
      .handle("project.archive", ({ params, payload }) =>
        Effect.gen(function* () {
          const caller = yield* Caller

          if (!Predicate.isTagged(caller, "Remote")) yield* userOnly("project.archive")
          else if (caller.session !== undefined)
            return yield* new Forbidden({
              method: "project.archive",
              message: "project.archive from another machine is the user's own, not a session's",
            })
          const target = yield* byId(params.projectId)

          return yield* archives.archive(target.id, { force: payload.force })
        }),
      )
      .handle("project.locate", ({ query: { directory } }) =>
        Effect.map(knownAt(directory), (found) => ({ projectId: found.id, directory: found.directory })),
      )
      .handle("project.list", ({ query }) =>
        Effect.gen(function* () {
          const page = yield* pageRequest(query)

          return pageReply(yield* projectStore.pageProjects(query.all === true, page))
        }),
      )
      .handle("project.create", ({ payload: { directory, from } }) =>
        Effect.gen(function* () {
          const created = yield* withProjectPlatform(createProject(directory, from))

          return {
            directory: created.directory,
            folders: created.folders.map((folder) => ({
              name: folder.name,
              source: folder.source,
              path: folder.path,
              branch: folder.branch,
              uncommitted: [...folder.uncommitted],
              ...(folder.origin !== undefined && { origin: folder.origin }),
            })),
          }
        }),
      )
      .handle("project.info", () =>
        Effect.gen(function* () {
          const caller = yield* Caller

          if (!Predicate.isTagged(caller, "Remote"))
            return yield* scope("project.info").pipe(Effect.flatMap(project.info))

          if (caller.projectId === undefined)
            return yield* new Forbidden({
              method: "project.info",
              message: `project.info acts on a project: send ${REMOTE_PROJECT_HEADER}`,
            })

          if ((yield* projectStore.projectDirectory(caller.projectId)) === undefined)
            return yield* new ProjectNotFound({ project: caller.projectId })

          return yield* project.info({ id: caller.projectId })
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
