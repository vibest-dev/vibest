import { equalToReplay } from "@vibest/core/bus"
import { PlatformNode } from "@vibest/core/effect/platform"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import { memorySqlOnly, memorySqlite } from "@vibest/core/fakes/sqlite"
import { Harnesses } from "@vibest/core/harness/registry"
import { Builtins, builtinsNode } from "@vibest/core/plugin"
import { PluginLoader, pluginLoaderNode } from "@vibest/core/plugin/sources"
import { Projectors } from "@vibest/core/reactor"
import { Processes } from "@vibest/core/runtime/processes"
import { SearchIndex } from "@vibest/core/search/search-index"
import { SearchStore } from "@vibest/core/search/store"
import { Git } from "@vibest/core/worktree/git"
import { FakeRuntime, type FakeRuntimeOptions } from "@vibest/plugin/fakes/fake-runtime"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, Layer, Stream } from "effect"
import { SqlClient } from "effect/sql"

import { platformNode, replacements as vibestd } from "../src/vibestd/bun.ts"

export const fakeProcesses = LayerNode.make({ service: FakeProcesses, layer: FakeProcesses.layer, deps: [] })

export const processes = LayerNode.make({
  service: Processes.Service,
  layer: Layer.effect(
    Processes.Service,
    Effect.map(FakeProcesses, (fake) => fake.processes),
  ),
  deps: [fakeProcesses],
})

export const fakeGit = LayerNode.make({ name: "@vibest/cli/FakeGit", layer: FakeGit.layers, deps: [platformNode] })

export const fakeRuntime = (options: FakeRuntimeOptions = {}) =>
  LayerNode.make({ service: FakeRuntime, layer: FakeRuntime.layer(options), deps: [platformNode] })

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

const searchRecords = Layer.effect(
  SearchIndex.Records,
  Effect.map(Harnesses.Service, (harnesses) => {
    let reads = 0

    return (harness: string) => {
      const transcript = harnesses.find(harness)?.transcript

      return (
        transcript && {
          stamp: () => Effect.sync(() => String(reads++)),
          steps: (source, from) => Stream.fromEffect(transcript(source, from)),
        }
      )
    }
  }),
)

const searchIndex = LayerNode.make({
  service: SearchIndex.Service,
  layer: SearchIndex.layer.pipe(
    Layer.provide([SearchStore.layer, searchRecords]),
    Layer.provide(Layer.fresh(memorySqlOnly)),
    Layer.orDie,
  ),
  deps: [Harnesses.node],
})

export const base: LayerNode.Replacements = [
  PlatformNode.sqlClient.replace(checkedSqlite),
  SearchIndex.node.replace(searchIndex),
  Git.node.replace(fakeGit),
  builtinsNode.replace(Layer.succeed(Builtins, [])),
  pluginLoaderNode.replace(
    Layer.succeed(PluginLoader, {
      prepare: Effect.void,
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
  LayerNode.compile(root, { replacements: [...vibestd, ...base, ...replacements] })
