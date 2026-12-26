import { SessionId } from "@vibest/schema/id"
import { ProcessEvent } from "@vibest/schema/process-event"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, FileSystem, Layer, Path } from "effect"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import * as Reactor from "../reactor.ts"
import { SessionStore } from "../session/store.ts"
import { Git } from "../worktree/git.ts"
import { projectRepositories } from "./create.ts"
import { ProjectStore } from "./store.ts"

export * as ProjectRefresh from "./refresh.ts"

export const node = LayerNode.make({
  name: "@vibest/ProjectRefresh",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const projectStore = yield* ProjectStore.Service
      const sessionStore = yield* SessionStore.Service
      const git = yield* Git.Service
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const reactor = yield* Reactor.make

      yield* reactor.on([ProcessEvent.Started], (event) =>
        Effect.gen(function* () {
          const session = yield* sessionStore.getSession(SessionId.make(event.data.sessionId))

          if (session === undefined) return
          const directory = yield* projectStore.projectDirectory(session.projectId)

          if (directory === undefined) return

          const repositories = yield* projectRepositories(directory).pipe(
            Effect.provideService(Git.Service, git),
            Effect.provideService(FileSystem.FileSystem, fs),
            Effect.provideService(Path.Path, path),
          )

          yield* projectStore.refreshRepositories(session.projectId, repositories)
        }),
      )
    }),
  ),
  deps: [Bus.node, ProjectStore.node, SessionStore.node, Git.node, PlatformNode.fileSystem, PlatformNode.path],
})
