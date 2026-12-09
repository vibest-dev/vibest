import { ProjectStore } from "@vibest/core/project/store"
import { SessionStore } from "@vibest/core/session/store"
import { Git } from "@vibest/core/worktree/git"
import { list } from "@vibest/core/worktree/list"
import { VibestApi } from "@vibest/protocol/api"
import { PROJECT_HEADER } from "@vibest/protocol/protocol"
import { Layout } from "@vibest/schema/layout"
import { Effect, FileSystem, Path } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { askedHere } from "../gates.ts"
import { Remote } from "../machine/remote.ts"

export const WorktreeHandler = HttpApiBuilder.group(VibestApi, "server.worktree", (handlers) =>
  Effect.gen(function* () {
    const remote = yield* Remote.Service
    const projectStore = yield* ProjectStore.Service
    const sessionStore = yield* SessionStore.Service
    const git = yield* Git.Service
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const layout = yield* Layout

    const listed = (project: string | undefined) =>
      list(project).pipe(
        Effect.provideService(ProjectStore.Service, projectStore),
        Effect.provideService(SessionStore.Service, sessionStore),
        Effect.provideService(Git.Service, git),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.provideService(Layout, layout),
      )

    return handlers.handle("worktree.list", ({ query: { machine }, headers }) =>
      Effect.gen(function* () {
        const project = headers[PROJECT_HEADER]

        if (machine !== undefined) {
          yield* askedHere("worktree.list", "worktrees")

          return yield* remote.worktrees(machine, project)
        }

        return yield* listed(project)
      }),
    )
  }),
)
