import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import type { Harness as HarnessPlugin } from "@vibest/plugin/effect"
import { Layout } from "@vibest/schema/layout"
import { harnessesLayer } from "@vibest/testkit/harnesses"
import { ConfigProvider, Effect, Layer } from "effect"

import { Harness, startable } from "../src/harness.ts"

const marked: HarnessPlugin.HarnessDefinition = {
  id: "marked",
  binary: "sh",
  ownSessionId: false,
  systemPromptInPrompt: false,
  interruptKey: "esc",
  delivery: "typed",
  ready: "runtime",
  promptArgs: [],
  launchArgs: () => [],
  models: { args: () => [], answer: () => [] },
  setup: {
    summary: "Mark the plugin",
    file: ({ home }) => path.join(home, "harness", "config.txt"),
    edit: (current, { pluginDir }) =>
      current === "broken"
        ? { problem: "broken" }
        : current?.includes(pluginDir)
          ? undefined
          : { after: `${current ?? ""}${pluginDir}\n` },
  },
}

const world = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-harness-setup-"))
  const shipped = path.join(root, "cache", "1.0", "harnesses")
  fs.mkdirSync(path.join(shipped, "marked"), { recursive: true })
  const home = path.join(root, "home")
  const file = path.join(home, "harness", "config.txt")

  const layer = Harness.layer.pipe(
    Layer.provideMerge(harnessesLayer([marked])),
    Layer.provideMerge(Layer.effect(Layout, Layout.make(path.join(root, "vibest")))),
    Layer.provideMerge(BunServices.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({ VIBEST_HARNESSES: shipped, HOME: home, PATH: process.env.PATH ?? "" }),
      ),
    ),
  )

  return { root, home, file, layer, stable: path.join(root, "vibest", "harnesses", "marked") }
}

describe("harness setup", () => {
  it.effect(
    "names the stable plugin folder, and the harness is unavailable until the reviewed change is applied",
    () => {
      const w = world()

      return Effect.gen(function* () {
        const harness = yield* Harness.Service
        assert.strictEqual(
          fs.readlinkSync(path.join(w.root, "vibest", "harnesses")),
          path.join(w.root, "cache", "1.0", "harnesses"),
        )
        const plan = yield* harness.setupPlan("marked")
        assert.deepStrictEqual(plan, {
          harness: "marked",
          summary: "Mark the plugin",
          targetPath: w.file,
          before: null,
          after: `${w.stable}\n`,
        })
        const refused = yield* Effect.flip(startable("marked", null))
        assert.include(refused.message, "vibest harness setup marked")

        yield* harness.applySetup("marked", null)
        assert.strictEqual(fs.readFileSync(w.file, "utf8"), `${w.stable}\n`)
        assert.isUndefined(yield* harness.setupPlan("marked"))
        yield* startable("marked", null)
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect(
    "leaves the file as it is when it changed since the review, or when the harness refuses its content",
    () => {
      const w = world()
      fs.mkdirSync(path.dirname(w.file), { recursive: true })
      fs.writeFileSync(w.file, "mine\n")

      return Effect.gen(function* () {
        const harness = yield* Harness.Service
        const stale = yield* Effect.flip(harness.applySetup("marked", null))
        assert.include(stale.message, "changed since you reviewed it")
        assert.strictEqual(fs.readFileSync(w.file, "utf8"), "mine\n")

        fs.writeFileSync(w.file, "broken")
        const broken = yield* Effect.flip(harness.setupPlan("marked"))
        assert.strictEqual(broken.message, `${w.file}: broken`)
        assert.strictEqual(fs.readFileSync(w.file, "utf8"), "broken")
      }).pipe(Effect.provide(w.layer))
    },
  )
})
