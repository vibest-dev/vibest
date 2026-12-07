import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { BunServices } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import type { Harness as HarnessPlugin } from "@vibest/plugin/effect"
import { Layout } from "@vibest/schema/layout"
import { harnessesLayer } from "@vibest/testkit/harnesses"
import { ConfigProvider, Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"

import { FAILED_MODELS_TTL, Harness, harnessCatalog } from "../src/harness.ts"
import { MODELS_TIMEOUT } from "../src/harness/models.ts"
import { Harnesses } from "../src/harness/registry.ts"

const fake = (id: string): HarnessPlugin.HarnessDefinition => ({
  id,
  binary: id,
  ownSessionId: false,
  systemPromptInPrompt: false,
  interruptKeys: ["esc"],
  delivery: "typed",
  ready: "runtime",
  promptArgs: [],
  launchArgs: () => [],
  models: {
    args: () => [],
    answer: (lines) =>
      lines.length === 0 ? undefined : lines.map((model) => ({ model, name: model, default: false })),
  },
})

const world = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vibest-harness-catalog-"))
  const shipped = path.join(root, "harnesses")
  const bin = path.join(root, "bin")
  fs.mkdirSync(bin)
  const probe = (id: string) => path.join(root, `${id}.probe`)

  const install = (id: string, body: string) => {
    fs.mkdirSync(path.join(shipped, id), { recursive: true })
    fs.writeFileSync(path.join(bin, id), `#!/bin/sh\necho x >> "${probe(id)}"\n${body}\n`)
    fs.chmodSync(path.join(bin, id), 0o755)
  }

  process.env.PATH = `${bin}:${process.env.PATH}`
  install("quick", "echo quick-model")
  install("hang", "exec sleep 600")
  install("old", "echo old 1.0.0")

  const layer = Harness.layer.pipe(
    Layer.provideMerge(harnessesLayer([fake("quick"), fake("hang"), { ...fake("old"), version: { min: "2.0.0" } }])),
    Layer.provideMerge(Layer.effect(Layout, Layout.make(path.join(root, "vibest")))),
    Layer.provideMerge(BunServices.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({ VIBEST_HARNESSES: shipped, HOME: root, PATH: `${bin}:/usr/bin:/bin` }),
      ),
    ),
  )

  const probes = (id: string) =>
    fs.existsSync(probe(id)) ? fs.readFileSync(probe(id), "utf8").split("\n").filter(Boolean).length : 0

  const started = (id: string): Effect.Effect<void> =>
    Effect.suspend(() =>
      probes(id) > 0
        ? Effect.void
        : Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 10))).pipe(Effect.andThen(started(id))),
    )

  return { layer, probes, started, install }
}

describe("harness catalog", () => {
  it.effect("answers within one model-listing bound when a harness never answers, and names why", () => {
    const w = world()

    return Effect.gen(function* () {
      yield* Effect.flatMap(Harness.Service, (harness) => harness.models("quick", null))
      const listing = yield* Effect.forkChild(harnessCatalog)
      yield* w.started("hang")
      yield* TestClock.adjust(MODELS_TIMEOUT)
      const [quick, hang] = yield* Fiber.join(listing)

      assert.deepStrictEqual(
        quick?.models.map((m) => m.model),
        ["quick-model"],
      )
      assert.isNull(quick?.problem)
      assert.deepStrictEqual(hang?.models, [])
      assert.include(hang?.problem, "hang did not list its models")
    }).pipe(Effect.provide(w.layer))
  })

  it.effect("shares one model discovery between concurrent callers", () => {
    const w = world()

    return Effect.gen(function* () {
      const first = yield* Effect.forkChild(harnessCatalog)
      const second = yield* Effect.forkChild(harnessCatalog)
      yield* w.started("hang")
      yield* w.started("quick")
      yield* TestClock.adjust(MODELS_TIMEOUT)
      yield* Fiber.join(first)
      yield* Fiber.join(second)

      assert.strictEqual(w.probes("hang"), 1)
      assert.strictEqual(w.probes("quick"), 1)
    }).pipe(Effect.provide(w.layer))
  })

  it.effect(
    "remembers a failed discovery: later lists answer at once with the same problem, and a background retry clears it once the harness is fixed",
    () => {
      const w = world()

      return Effect.gen(function* () {
        const first = yield* Effect.forkChild(harnessCatalog)
        yield* w.started("hang")
        yield* TestClock.adjust(MODELS_TIMEOUT)
        const failed = (yield* Fiber.join(first))[1]?.problem
        assert.include(failed, "hang did not list its models")

        assert.strictEqual((yield* harnessCatalog)[1]?.problem, failed)
        assert.strictEqual(w.probes("hang"), 1)

        w.install("hang", "echo hang-model")
        yield* TestClock.adjust(FAILED_MODELS_TTL)
        assert.strictEqual((yield* harnessCatalog)[1]?.problem, failed)

        const fixed = (): Effect.Effect<ReadonlyArray<string>, never, Harness.Service | Harnesses.Service> =>
          Effect.flatMap(harnessCatalog, ([, hang]) =>
            hang?.problem === null
              ? Effect.succeed(hang.models.map((m) => m.model))
              : Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 10))).pipe(Effect.andThen(fixed())),
          )

        assert.deepStrictEqual(yield* fixed(), ["hang-model"])
        assert.strictEqual(w.probes("hang"), 2)
      }).pipe(Effect.provide(w.layer))
    },
  )

  it.effect("probes a harness's version once per list", () => {
    const w = world()

    return Effect.gen(function* () {
      const first = yield* Effect.forkChild(harnessCatalog)
      yield* w.started("hang")
      yield* w.started("quick")
      yield* TestClock.adjust(MODELS_TIMEOUT)
      yield* Fiber.join(first)
      const before = w.probes("old")
      const old = (yield* harnessCatalog)[2]

      assert.strictEqual(old?.version, "1.0.0")
      assert.include(old?.problem, "old 1.0.0 is too old")
      assert.strictEqual(w.probes("old") - before, 1)
    }).pipe(Effect.provide(w.layer))
  })
})
