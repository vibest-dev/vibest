import { type Project, ProjectArchiveRefused } from "@vibest/schema/project"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FileSystem, Layer, Path } from "effect"

import { AutomationService } from "../automation/service.ts"
import { sessionEnded } from "../database/rows.ts"
import { PlatformNode } from "../effect/platform.ts"
import { logFailure } from "../reactor.ts"
import { Session } from "../session.ts"
import { SessionStore } from "../session/store.ts"
import { WorktreeLocation } from "../worktree/location.ts"
import { ProjectStore } from "./store.ts"

export * as ProjectArchive from "./archive.ts"

export const make = Effect.gen(function* () {
  const projectStore = yield* ProjectStore.Service
  const sessionStore = yield* SessionStore.Service
  const sessions = yield* Session.Service
  const automations = yield* AutomationService.Service
  const location = yield* WorktreeLocation.Service
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path

  const pauseAutomations = (projectId: Project.Id) =>
    Effect.gen(function* () {
      const active = yield* automations.list({ projectId, status: "active" })

      const paused = yield* Effect.forEach(active, (automation) =>
        automations.pause(automation.automationId).pipe(
          Effect.as([automation.automationId]),
          Effect.catchTag("AutomationNotFound", () => Effect.succeed([])),
        ),
      )

      return paused.flat()
    })

  const archive = Effect.fn("ProjectArchive.archive")(function* (
    projectId: Project.Id,
    options: { readonly force?: boolean | undefined; readonly sweep?: boolean | undefined } = {},
  ) {
    const unarchived = yield* sessionStore.listSessions({ projectId, stopped: true, archived: false })
    const live = unarchived.filter((row) => !sessionEnded(row)).map((row) => row.id)

    if (live.length > 0 && options.force !== true)
      return yield* new ProjectArchiveRefused({
        message: `${projectId} still has live sessions: ${live.join(", ")}; archive them with vibest archive <id>, or pass --force to archive them with the project`,
        reason: { type: "live_sessions", sessionIds: live },
      })

    const archivedSessions = unarchived.map((row) => row.id)
    const directory = yield* projectStore.projectDirectory(projectId)
    const kept = new Map<string, Project.Archived["keptWorktrees"][number]>()

    for (const id of archivedSessions) {
      const outcome = yield* sessions.archive(id, { yes: options.force === true || options.sweep === true }).pipe(
        Effect.mapError(
          (e) =>
            new ProjectArchiveRefused({
              message: `archiving ${id} failed: ${e.message}`,
              reason: { type: "session_archive_failed", sessionId: id },
            }),
        ),
      )

      if (outcome.worktree === "kept" && (yield* location.managed(outcome.path, directory)))
        kept.set(outcome.path, { sessionId: id, path: outcome.path, reasons: outcome.reasons })
      else kept.delete(outcome.path)
    }

    const pausedAutomations = yield* pauseAutomations(projectId)
    yield* projectStore.setArchived(projectId, true)

    return {
      projectId,
      archivedSessionIds: archivedSessions,
      keptWorktrees: [...kept.values()],
      pausedAutomationIds: pausedAutomations,
    }
  })

  const gone = (directory: string) =>
    Effect.gen(function* () {
      if (!path.isAbsolute(directory)) return false
      const exists = (p: string) => fs.exists(p).pipe(Effect.orElseSucceed(() => true))

      return !(yield* exists(directory)) && (yield* exists(path.dirname(directory)))
    })

  const sweep = Effect.fn("ProjectArchive.sweep")(function* () {
    const swept: Array<Project.Id> = []

    for (const project of yield* projectStore.listProjects()) {
      if (!(yield* gone(project.directory))) continue

      if (
        yield* archive(project.id, { sweep: true }).pipe(
          Effect.as(true),
          Effect.catchTag("ProjectArchiveRefused", () => Effect.succeed(false)),
        )
      )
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

  return { archive, sweep }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/ProjectArchive") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    ProjectStore.node,
    SessionStore.node,
    Session.node,
    AutomationService.node,
    WorktreeLocation.node,
    PlatformNode.fileSystem,
    PlatformNode.path,
  ],
})
