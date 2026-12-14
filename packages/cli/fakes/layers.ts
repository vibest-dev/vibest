import { equalToReplay } from "@vibest/core/bus"
import { PlatformNode } from "@vibest/core/effect/platform"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { memorySqlOnly, memorySqlite } from "@vibest/core/fakes/sqlite"
import { PluginLoader, pluginLoaderNode } from "@vibest/core/plugin/sources"
import { Projectors } from "@vibest/core/reactor"
import { Processes } from "@vibest/core/runtime/processes"
import { Git } from "@vibest/core/worktree/git"
import { FakeRuntime, type FakeRuntimeOptions } from "@vibest/plugin/fakes/fake-runtime"
import { parseConfigText } from "@vibest/schema/config-file"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, Layer, Stream } from "effect"
import { SqlClient } from "effect/sql"

import { services } from "../src/vibestd/platform.bun.ts"

export const platform = LayerNode.make({ name: "test/Platform", layer: services, deps: [] })

export const fakeProcesses = LayerNode.make({ service: FakeProcesses, layer: FakeProcesses.layer, deps: [] })

export const processes = LayerNode.make({
  service: Processes.Service,
  layer: Layer.effect(
    Processes.Service,
    Effect.map(FakeProcesses, (fake) => fake.processes),
  ),
  deps: [fakeProcesses],
})

export const fakeGit = LayerNode.make({ name: "test/FakeGit", layer: FakeGit.layers, deps: [platform] })

export const fakeRuntime = (options: FakeRuntimeOptions = {}) =>
  LayerNode.make({ service: FakeRuntime, layer: FakeRuntime.layer(options), deps: [platform] })

const hasEventLog = (sql: SqlClient.SqlClient) =>
  sql`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'event'`.pipe(Effect.map((rows) => rows.length > 0))

const replayChecked = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        if (!(yield* hasEventLog(sql))) return

        const difference = yield* equalToReplay(sql).pipe(
          Effect.provide(Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))),
        )

        if (difference !== undefined)
          return yield* Effect.die(new Error(`the projections differ from a replay of the log: ${difference}`))
      }).pipe(Effect.orDie),
    )
  }),
)

export const checkedSqlite = replayChecked.pipe(Layer.provideMerge(memorySqlOnly))

export const base: LayerNode.Replacements = [
  PlatformNode.fileSystem.replace(platform),
  PlatformNode.path.replace(platform),
  PlatformNode.digest.replace(platform),
  PlatformNode.secureRandom.replace(platform),
  PlatformNode.childProcessSpawner.replace(platform),
  PlatformNode.fetch.replace(platform),
  PlatformNode.sqlClient.replace(checkedSqlite),
  Git.node.replace(fakeGit),
  pluginLoaderNode.replace(
    Layer.succeed(PluginLoader, {
      prepare: Effect.void,
      parseJsonc: (text) => parseConfigText(text),
      graph: () => ({ files: [], unresolved: [] }),
      load: () => Promise.reject(new Error("the test plugin loader loads no module")),
      builtin: () => false,
      rejections: Stream.empty,
      watch: () => Stream.never,
    }),
  ),
  Processes.node.replace(processes),
]

export const compile = <A, E>(root: LayerNode.Graph<A, E>, replacements: LayerNode.Replacements = []) =>
  LayerNode.compile(root, { replacements: [...base, ...replacements] })
