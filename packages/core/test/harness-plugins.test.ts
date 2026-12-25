import { assert, describe, it } from "@effect/vitest"
import { pathsLayer } from "@vibest/core/fakes/files"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Harness } from "@vibest/core/harness"
import type { Harness as HarnessPlugin } from "@vibest/plugin/builtin"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import { ConfigProvider, Effect, Layer, Path } from "effect"

const plain: HarnessPlugin.HarnessDefinition = {
  id: "plain",
  binary: "sh",
  ownHarnessSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  delivery: "typed",
  promptArgs: [],
  launchArgs: () => [],
  models: { args: () => [], answer: () => [] },
}

const noProcess = FakeSpawner.make(() => Effect.die("finding a plugin folder starts no process")).layer

const embeddedPluginDir = () => {
  const embedded = "/root/embedded/harnesses"

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provideMerge(harnessesLayer([plain])),
    Layer.provideMerge(Layer.effect(Layout, Layout.make("/root/vibest"))),
    Layer.provideMerge(Layer.succeed(EmbeddedAssets, () => ({ harnesses: embedded, skills: "/root/skills" }))),
    Layer.provideMerge(Layer.mergeAll(noProcess, pathsLayer(new Map([[`${embedded}/plain`, 0]])), Path.layer)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ PATH: "/bin" }))),
  )

  return Effect.flatMap(Harness.Service, (harness) => harness.plugin("plain")).pipe(
    Effect.map((dir) => ({ dir, embedded })),
    Effect.provide(layer),
  )
}

const besideBinary = (binary: string, folders: ReadonlyArray<string>) => {
  const root = "/root"

  const present = new Map(
    folders.flatMap((folder) => [[`${root}/${folder}`, 0] as const, [`${root}/${folder}/plain`, 0] as const]),
  )

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provideMerge(harnessesLayer([plain])),
    Layer.provideMerge(Layer.succeed(EmbeddedAssets, () => undefined)),
    Layer.provideMerge(Layer.mergeAll(noProcess, pathsLayer(present), Path.layer)),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ PATH: "/bin" }))),
    Layer.provide(Layer.succeed(VibestCommand, [`${root}/${binary}`])),
  )

  return Effect.flatMap(Harness.Service, (harness) => harness.plugin("plain")).pipe(
    Effect.map((dir) => dir.slice(root.length + 1)),
    Effect.provide(layer),
  )
}

describe("harness plugin folder", () => {
  it.effect(
    "a source build finds its fresh dist/harnesses before a stale harnesses/ beside it; an install finds its harnesses/",
    () =>
      Effect.gen(function* () {
        assert.strictEqual(
          yield* besideBinary("cli/dist/vibest", ["cli/harnesses", "cli/dist/harnesses"]),
          "cli/dist/harnesses/plain",
        )
        assert.strictEqual(yield* besideBinary("install/bin/vibest", ["install/harnesses"]), "install/harnesses/plain")
      }),
  )

  it.effect("takes the plugins vibestd materialized from its embedded assets", () =>
    Effect.gen(function* () {
      const { dir, embedded } = yield* embeddedPluginDir()
      assert.strictEqual(dir, `${embedded}/plain`)
    }),
  )
})
