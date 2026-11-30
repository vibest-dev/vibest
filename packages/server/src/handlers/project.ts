import { withHeaders } from "@vibest/client/client"
import { Identity } from "@vibest/core/identity"
import { Project } from "@vibest/core/project"
import { ProjectArchive } from "@vibest/core/project/archive"
import { createProject } from "@vibest/core/project/create"
import { moveProjectHere, resolveProject } from "@vibest/core/project/identity"
import { ProjectStore } from "@vibest/core/project/store"
import { Git } from "@vibest/core/worktree/git"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller, CliCaller, UserCaller } from "@vibest/protocol/middleware"
import { remoteHeaders } from "@vibest/protocol/protocol"
import { Layout } from "@vibest/schema/layout"
import { NoSuchProject } from "@vibest/schema/project"
import { Effect, FileSystem, Path, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Machines } from "../machine/machines.ts"
import { Remote } from "../machine/remote.ts"
import * as CallerChecks from "./caller.ts"

export const ProjectHandler = HttpApiBuilder.group(VibestApi, "server.project", (handlers) =>
  Effect.gen(function* () {
    const { scope, userOnly, atProject, findAt } = yield* CallerChecks.Service
    const projectStore = yield* ProjectStore.Service
    const self = yield* Identity.Service
    const machines = yield* Machines.Service
    const project = yield* Project.Service
    const remote = yield* Remote.Service
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const git = yield* Git.Service
    const layout = yield* Layout
    const archives = yield* ProjectArchive.Service

    const byId = (ref: string) =>
      Effect.gen(function* () {
        const found = (yield* projectStore.listProjects({ archived: true })).filter(
          (row) => row.id === ref || row.id.startsWith(ref),
        )

        const exact = found.find((row) => row.id === ref)

        if (exact !== undefined) return exact

        if (found.length !== 1) return yield* new NoSuchProject({ project: ref })

        return found[0]!
      })

    const byDirectory = (directory: string) =>
      Effect.gen(function* () {
        const recorded =
          (yield* projectStore.projectAt(path.resolve(directory))) ??
          (yield* findAt(directory).pipe(Effect.catchTag("NotInRepository", () => Effect.succeed(undefined))))

        if (recorded === undefined) return yield* new NoSuchProject({ project: directory })

        return recorded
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
      .handle("project.open", ({ payload: { directory, machine } }) =>
        Effect.gen(function* () {
          const caller = yield* Caller
          const away = machine !== undefined

          if (away) {
            if (Predicate.isTagged(caller, "Remote"))
              return yield* new Forbidden({
                method: "project.open",
                message: "a remote opens projects only on this machine",
              })
            const link = yield* machines.link(machine!)

            return yield* link
              .call(
                withHeaders(
                  link.client["server.project"]["project.open"]({
                    payload: directory === undefined ? {} : { directory },
                  }),
                  remoteHeaders(self.id),
                ),
              )
              .pipe(Effect.catchTag("NoSuchSession", (e) => Effect.die(e)))
          }

          if (!Predicate.isTagged(caller, "Remote")) yield* userOnly("project.open")
          const target = directory ?? (Predicate.isTagged(caller, "Cli") ? caller.repositoryRoot : undefined)

          if (target === undefined)
            return yield* new Forbidden({ method: "project.open", message: "project.open needs directory" })

          const opened = yield* resolveProject(projectStore, yield* atProject(target))

          return { projectId: opened.id, directory: opened.directory }
        }),
      )
      .handle("project.move", ({ payload: { from } }) =>
        Effect.gen(function* () {
          const c = yield* CliCaller

          const moved = yield* withProjectPlatform(
            moveProjectHere(projectStore, yield* atProject(c.repositoryRoot), from),
          )

          return {
            projectId: moved.id,
            directory: moved.directory,
            from: moved.from,
            repaired: moved.repaired,
            manual: moved.manual,
          }
        }),
      )
      .handle("project.archive", ({ payload }) =>
        Effect.gen(function* () {
          const c = yield* UserCaller
          const directory = payload.directory ?? (Predicate.isTagged(c, "Cli") ? c.repositoryRoot : undefined)

          if (payload.project === undefined && directory === undefined)
            return yield* new Forbidden({
              method: "project.archive",
              message: "project.archive needs project or directory",
            })

          const target = payload.project !== undefined ? yield* byId(payload.project) : yield* byDirectory(directory!)

          return yield* archives.archive(target.id, { force: payload.force })
        }),
      )
      .handle("project.unarchive", ({ payload }) =>
        Effect.gen(function* () {
          const target = yield* byId(payload.project)
          yield* archives.unarchive(target.id)

          return { id: target.id, directory: target.directory }
        }),
      )
      .handle("project.list", ({ query }) => projectStore.listProjects({ archived: query.archived === true }))
      .handle("project.create", ({ payload: { directory, from } }) =>
        Effect.gen(function* () {
          const c = yield* UserCaller

          const created = yield* withProjectPlatform(
            createProject(directory, from, Predicate.isTagged(c, "Cli") ? c.repositoryRoot : directory),
          )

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
      .handle("project.info", () => scope("project.info").pipe(Effect.flatMap(project.info)))
      .handle("project.search", ({ query }) =>
        scope("project.search").pipe(Effect.flatMap((s) => project.search(s, query))),
      )
      .handle("project.clone", ({ payload: { url, directory, machine } }) =>
        Effect.gen(function* () {
          const away = machine !== undefined

          if (away && Predicate.isTagged(yield* Caller, "Remote"))
            return yield* new Forbidden({ method: "project.clone", message: "a remote clones only on this machine" })

          return remote.clone(away ? machine : undefined, { url, directory })
        }),
      )
  }),
)
