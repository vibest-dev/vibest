import { ConfigWorktree } from "@vibest/schema/config/worktree"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Config as EffectConfig, Context, Effect, FileSystem, Layer, Path } from "effect"

import { Config } from "../config.ts"
import { PlatformNode } from "../effect/platform.ts"

export * as WorktreeLocation from "./location.ts"

export interface Interface {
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

  const configured = Effect.map(config.current, ({ worktree }) => worktree?.directory)
  const real = (directory: string) => fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory))

  const parentFor = (projectDirectory: string) =>
    Effect.map(configured, (directory) =>
      ConfigWorktree.parentFor(path, { directory, worktrees: layout.worktrees, userHome, project: projectDirectory }),
    )

  const roots = (projectDirectory: string | undefined) =>
    Effect.map(
      projectDirectory === undefined ? Effect.succeed(layout.worktrees) : parentFor(projectDirectory),
      (parent) => (parent === layout.worktrees ? [layout.worktrees] : [layout.worktrees, parent]),
    )

  const managed = (directory: string, projectDirectory: string | undefined) =>
    Effect.flatMap(configured, (parent) =>
      ConfigWorktree.owned(
        path,
        real,
        { directory: parent, worktrees: layout.worktrees, userHome, project: projectDirectory },
        directory,
      ),
    )

  return Service.of({ parentFor, roots, managed })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Config.node, PlatformNode.layout, PlatformNode.fileSystem, PlatformNode.path],
})
