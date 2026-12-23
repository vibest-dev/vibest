import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import { list } from "@vibest/core/worktree/list"
import { WorktreeLocation } from "@vibest/core/worktree/location"
import { VibestApi } from "@vibest/protocol/api"
import { pageReply } from "@vibest/schema/page"
import { Effect, FileSystem, Path } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const WorktreeHandler = HttpApiBuilder.group(VibestApi, "server.worktree", (handlers) =>
  Effect.gen(function* () {
    const { callProject } = yield* CallerChecks.Service
    const projectStore = yield* ProjectStore.Service
    const sessionStore = yield* SessionStore.Service
    const git = yield* Git.Service
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const location = yield* WorktreeLocation.Service

    const listed = (project: string | undefined) =>
      list(project).pipe(
        Effect.provideService(ProjectStore.Service, projectStore),
        Effect.provideService(SessionStore.Service, sessionStore),
        Effect.provideService(Git.Service, git),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(WorktreeLocation.Service, location),
      )

    return handlers.handle("worktree.list", () =>
      callProject.pipe(
        Effect.flatMap(listed),
        Effect.map((data) => pageReply({ data })),
      ),
    )
  }),
)
