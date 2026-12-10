import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import type { Harness as HarnessPlugin } from "@vibest/plugin/effect"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import { memoryBus } from "@vibest/testkit/unit-helpers"
import { ConfigProvider, Effect, Layer } from "effect"

import { harnessesLayer } from "../../core/fakes/harnesses.ts"
import { Harness } from "../../core/src/harness.ts"

const plain: HarnessPlugin.HarnessDefinition = {
  id: "plain",
  binary: "sh",
  ownHarnessSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  delivery: "typed",
  ready: "runtime",
  promptArgs: [],
  launchArgs: () => [],
  models: { args: () => [], answer: () => [] },
}

const pluginDirWith = (overrideExists: boolean) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-harness-plugins-"))
  const embedded = path.join(root, "embedded", "harnesses")
  fs.mkdirSync(path.join(embedded, "plain"), { recursive: true })
  const explicit = path.join(root, "explicit")
  fs.mkdirSync(path.join(explicit, "plain"), { recursive: true })
  const configured = overrideExists ? explicit : path.join(root, "gone")

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provideMerge(harnessesLayer([plain])),
    Layer.provideMerge(Layer.effect(Layout, Layout.make(path.join(root, "vibest")))),
    Layer.provideMerge(
      Layer.succeed(EmbeddedAssets, () => ({ harnesses: embedded, skills: path.join(root, "skills") })),
    ),
    Layer.provideMerge(BunServices.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          VIBEST_HARNESSES_DIR: configured,
          PATH: process.env.PATH ?? "",
        }),
      ),
    ),
  )

  return Effect.flatMap(Harness.Service, (harness) => harness.plugin("plain")).pipe(
    Effect.map((dir) => ({ dir, embedded, explicit })),
    Effect.provide(layer),
  )
}

const besideBinary = (binary: string, folders: ReadonlyArray<string>) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-harness-beside-"))

  for (const folder of folders) fs.mkdirSync(path.join(root, folder, "plain"), { recursive: true })

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provideMerge(harnessesLayer([plain])),
    Layer.provideMerge(Layer.succeed(EmbeddedAssets, () => undefined)),
    Layer.provideMerge(BunServices.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ PATH: process.env.PATH ?? "" }))),
    Layer.provide(Layer.succeed(VibestCommand, [path.join(root, binary)])),
  )

  return Effect.flatMap(Harness.Service, (harness) => harness.plugin("plain")).pipe(
    Effect.map((dir) => path.relative(fs.realpathSync(root), fs.realpathSync(dir))),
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
          path.join("cli", "dist", "harnesses", "plain"),
        )
        assert.strictEqual(
          yield* besideBinary("install/bin/vibest", ["install/harnesses"]),
          path.join("install", "harnesses", "plain"),
        )
      }),
  )

  it.effect("a VIBEST_HARNESSES_DIR that does not exist falls back to the embedded plugins", () =>
    Effect.gen(function* () {
      const { dir, embedded } = yield* pluginDirWith(false)
      assert.strictEqual(fs.realpathSync(dir), fs.realpathSync(path.join(embedded, "plain")))
    }),
  )

  it.effect("an existing VIBEST_HARNESSES_DIR overrides the embedded plugins", () =>
    Effect.gen(function* () {
      const { dir, explicit } = yield* pluginDirWith(true)
      assert.strictEqual(fs.realpathSync(dir), fs.realpathSync(path.join(explicit, "plain")))
    }),
  )
})
