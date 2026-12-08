import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import type { Harness as HarnessPlugin } from "@vibest/plugin/effect"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { memoryBus } from "@vibest/testkit/unit-helpers"
import { ConfigProvider, Effect, Layer } from "effect"

import { harnessesLayer } from "../fakes/harnesses.ts"
import { Harness } from "../src/harness.ts"

const plain: HarnessPlugin.HarnessDefinition = {
  id: "plain",
  binary: "sh",
  ownSessionId: false,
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
          VIBEST_HARNESSES: configured,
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

describe("harness plugin folder", () => {
  it.effect("a VIBEST_HARNESSES that does not exist falls back to the embedded plugins", () =>
    Effect.gen(function* () {
      const { dir, embedded } = yield* pluginDirWith(false)
      assert.strictEqual(fs.realpathSync(dir), fs.realpathSync(path.join(embedded, "plain")))
    }),
  )

  it.effect("an existing VIBEST_HARNESSES overrides the embedded plugins", () =>
    Effect.gen(function* () {
      const { dir, explicit } = yield* pluginDirWith(true)
      assert.strictEqual(fs.realpathSync(dir), fs.realpathSync(path.join(explicit, "plain")))
    }),
  )
})
