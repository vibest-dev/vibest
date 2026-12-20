import { ConfigWorktree } from "@vibest/schema/config/worktree"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Config as EffectConfig, Context, Effect, FileSystem, Layer, Path, Ref, Stream } from "effect"

import { Config } from "../config.ts"
import { PlatformNode } from "../effect/platform.ts"

export * as WorktreeLocation from "./location.ts"

export interface Setting {
  readonly directory: string | undefined
}

export interface Interface {
  readonly configure: (setting: Setting) => Effect.Effect<void>
  readonly parentFor: (projectDirectory: string) => Effect.Effect<string>
  readonly roots: (projectDirectory: string | undefined) => Effect.Effect<ReadonlyArray<string>>
  readonly managed: (directory: string, projectDirectory: string | undefined) => Effect.Effect<boolean>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/WorktreeLocation") {}

export const make = Effect.gen(function* () {
  const layout = yield* Layout
  const path = yield* Path.Path
  const fs = yield* FileSystem.FileSystem
  const config = yield* Config.Service

  const userHome = yield* EffectConfig.String("HOME").pipe(Effect.orElseSucceed(() => path.dirname(layout.home)))

  const setting = yield* Ref.make<Setting>({ directory: undefined })

  const parentFor = (projectDirectory: string) =>
    Effect.map(Ref.get(setting), ({ directory }) =>
      ConfigWorktree.parentFor(path, { directory, worktrees: layout.worktrees, userHome, project: projectDirectory }),
    )

  const roots = (projectDirectory: string | undefined) =>
    Effect.map(
      projectDirectory === undefined ? Effect.succeed(layout.worktrees) : parentFor(projectDirectory),
      (parent) => (parent === layout.worktrees ? [layout.worktrees] : [layout.worktrees, parent]),
    )

  const under = (root: string, directory: string) =>
    directory.startsWith(root.endsWith(path.sep) ? root : root + path.sep)

  const managed = (directory: string, projectDirectory: string | undefined) =>
    Effect.gen(function* () {
      for (const root of yield* roots(projectDirectory)) {
        if (under(root, directory)) return true
        const real = yield* fs.realPath(root).pipe(Effect.orElseSucceed(() => root))

        if (under(real, directory)) return true
      }

      return false
    })

  const configure = (next: Setting) => Ref.set(setting, next)
  const apply = (loaded: Config.Loaded) => configure({ directory: loaded.worktree?.directory })

  yield* Effect.flatMap(config.current, apply)
  yield* config.changes.pipe(Stream.runForEach(apply), Effect.forkScoped({ startImmediately: true }))

  return Service.of({ configure, parentFor, roots, managed })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Config.node, PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path],
})
