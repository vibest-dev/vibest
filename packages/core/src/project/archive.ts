import { ProjectArchiveRefused } from "@vibest/schema/project"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path } from "effect"

import { AutomationService } from "../automation/service.ts"
import { PlatformNode } from "../effect/platform.ts"
import { logFailure } from "../reactor.ts"
import { Session } from "../session.ts"
import { SessionStore } from "../session/store.ts"
import { ProjectStore } from "./store.ts"

export * as ProjectArchive from "./archive.ts"

export const make = Effect.gen(function* () {
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
  const sessions = yield* Session.Service
  const automations = yield* AutomationService.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const liveSessions = (projectId: string) =>
    sessionStore.listSessions({ projectId, unarchived: true }).pipe(Effect.map((rows) => rows.map((row) => row.id)))

  const pauseAutomations = (projectId: string) =>
    Effect.gen(function* () {
      const active = yield* automations.list({ projectId, status: "active" })

      return yield* Effect.forEach(active, (automation) =>
        automations.pause(automation.id).pipe(
          Effect.as(automation.id),
          Effect.catchTag("AutomationNotFoundError", () => Effect.succeed(automation.id)),
        ),
      )
    })

  const archive = Effect.fn("ProjectArchive.archive")(function* (
    projectId: string,
    options: { readonly force?: boolean | undefined } = {},
  ) {
    const live = yield* liveSessions(projectId)

    if (live.length > 0 && options.force !== true)
      return yield* new ProjectArchiveRefused({
        message: `${projectId} still has sessions that are not archived: ${live.join(", ")}; archive them with vibest archive <id>, or pass --force to archive them with the project`,
      })

    const keptWorktrees: Array<string> = []

    for (const id of live) {
      const outcome = yield* sessions
        .archive(id)
        .pipe(Effect.mapError((e) => new ProjectArchiveRefused({ message: `archiving ${id} failed: ${e.message}` })))

      if (outcome?.worktree === "kept") keptWorktrees.push(outcome.path)
    }

    const pausedAutomations = yield* pauseAutomations(projectId)
    yield* projectStore.archiveProject(projectId)

    return { id: projectId, archivedSessions: live, keptWorktrees, pausedAutomations }
  })

  const unarchive = Effect.fn("ProjectArchive.unarchive")((projectId: string) =>
    projectStore.unarchiveProject(projectId),
  )

  const gone = (directory: string) =>
    Effect.gen(function* () {
      const exists = (p: string) => fs.exists(p).pipe(Effect.orElseSucceed(() => true))

      return !(yield* exists(directory)) && (yield* exists(path.dirname(directory)))
    })

  const sweep = Effect.fn("ProjectArchive.sweep")(function* () {
    const swept: Array<string> = []

    for (const project of yield* projectStore.listProjects()) {
      if (!(yield* gone(project.directory))) continue

      if ((yield* liveSessions(project.id)).length > 0) continue
      yield* pauseAutomations(project.id)
      yield* projectStore.archiveProject(project.id)
      swept.push(project.id)
    }

    return swept
  })

  yield* Effect.forkScoped(
    sweep().pipe(
      Effect.tap((swept) =>
        swept.length === 0 ? Effect.void : Effect.log(`archived projects whose directory is gone: ${swept.join(", ")}`),
      ),
      logFailure("project sweep"),
    ),
  )

  return { archive, unarchive, sweep }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/ProjectArchive") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    ProjectStore.node,
    SessionStore.node,
    Session.node,
    AutomationService.node,
    PlatformNode.fileSystem,
    PlatformNode.path,
  ],
})
