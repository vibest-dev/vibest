import { assert, describe, it } from "@effect/vitest"
import { pathsLayer } from "@vibest/core/fakes/files"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Harness, harnessGet } from "@vibest/core/harness"
import type { Harness as HarnessPlugin } from "@vibest/plugin/builtin"
import { EmbeddedAssets, Layout } from "@vibest/schema/layout"
import { ConfigProvider, Effect, Layer, Path } from "effect"

const late: HarnessPlugin.HarnessDefinition = {
  id: "late",
  binary: "late",
  ownHarnessSessionId: false,
  systemPromptInPrompt: false,
  interrupt: { keys: ["esc"] },
  delivery: "typed",
  promptArgs: [],
  launchArgs: () => [],
  models: { args: () => ["models"], answer: (lines) => lines.map((model) => ({ model, default: false })) },
  version: { min: "1.0.0" },
}

const world = () => {
  const files = new Map<string, number>([["/shipped/late", 0]])

  const spawner = FakeSpawner.make((call) => {
    if (call.command === "/bin/zsh") return { stdout: "welcome banner\nHOME=/home\nPATH=/login/bin:/bin\n" }

    if (call.command === "/login/bin/late") return { stdout: "late 1.2.0\n" }

    if (call.command === "late") return { stdout: "late-model\n" }

    const dirs = String(call.env?.["PATH"] ?? "").split(":")
    const found = dirs.find((dir) => files.has(`${dir}/late`))

    return found === undefined ? { exitCode: 1 } : { stdout: `${found}/late\n` }
  })

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provideMerge(harnessesLayer([late])),
    Layer.provideMerge(Layer.effect(Layout, Layout.make("/home/vibest"))),
    Layer.provideMerge(Layer.succeed(EmbeddedAssets, () => ({ harnesses: "/shipped", skills: "/skills" }))),
    Layer.provideMerge(Layer.mergeAll(spawner.layer, pathsLayer(files), Path.layer)),
    Layer.provide(
      ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/home", PATH: "/usr/bin:/bin", SHELL: "/bin/zsh" })),
    ),
  )

  return {
    layer,
    install: (dir: string) => files.set(`${dir}/late`, 0),
    pathOf: (command: string) => spawner.calls.findLast((call) => call.command === command)?.env?.["PATH"],
  }
}

describe("harness lookup", () => {
  it.effect("finds a harness installed after vibestd started in a directory only the login shell's PATH has", () => {
    const w = world()

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      assert.isFalse(yield* harness.available("late"))
      assert.deepStrictEqual((yield* harnessGet("late")).status, { type: "missing", message: "late is not on PATH" })
      assert.strictEqual(yield* harness.path, "/usr/bin:/bin")

      w.install("/login/bin")
      assert.isTrue(yield* harness.available("late"))
      assert.strictEqual((yield* harnessGet("late")).status.type, "available")
      assert.strictEqual(yield* harness.path, "/login/bin:/bin:/usr/bin")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("runs the version check and the model listing with the PATH the late harness was found on", () => {
    const w = world()
    w.install("/login/bin")

    return Effect.gen(function* () {
      const harness = yield* Harness.Service
      assert.strictEqual(yield* harness.version("late"), "1.2.0")
      assert.strictEqual(w.pathOf("/login/bin/late"), "/login/bin:/bin:/usr/bin")

      const listed = yield* harness.models("late", null)
      assert.deepStrictEqual(
        listed.models.map((m) => m.model),
        ["late-model"],
      )
      assert.strictEqual(w.pathOf("late"), "/login/bin:/bin:/usr/bin")
    }).pipe(Effect.provide(w.layer))
  })
})
