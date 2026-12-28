import { assert, describe, it } from "@effect/vitest"
import { PlatformNode } from "@vibest/core/effect/platform"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Harness } from "@vibest/core/harness"
import { pi } from "@vibest/plugin-harnesses"
import { VibestCommand } from "@vibest/schema/layout"
import { ConfigProvider, Duration, Effect, Fiber, FileSystem, Layer, Path, Stream } from "effect"
import { TestClock } from "effect/testing"

const lister = (delay: (spawn: number) => Duration.Input) => {
  const spawned: Array<number> = []

  const fake = FakeSpawner.make((call) => {
    if (call.command === "/bin/sh") return { stdout: "/nowhere/pi\n" }
    const n = spawned.push(spawned.length)

    return {
      stdout: Stream.fromEffect(Effect.as(Effect.sleep(delay(n)), new TextEncoder().encode(`model-${n}\n`))),
    }
  })

  const definition = {
    ...pi,
    checkProvider: () => undefined,
    models: {
      args: () => ["models"],
      answer: (seen: ReadonlyArray<string>) => (seen.length === 0 ? undefined : [{ model: seen[0]!, default: true }]),
    },
  }

  const layer = Harness.layer.pipe(
    Layer.provide(memoryBus),
    Layer.provide(harnessesLayer([definition])),
    Layer.provide(fake.layer),
    Layer.provide(
      Layer.mergeAll(
        FileSystem.layerNoop({}),
        Layer.succeed(PlatformNode.FileExecutable, () => Effect.succeed(false)),
        Path.layer,
      ),
    ),
    Layer.provide(Layer.succeed(VibestCommand, ["vibest"])),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: "/nowhere", PATH: "" }))),
  )

  return { spawned, layer }
}

const names = (models: ReadonlyArray<{ readonly model: string }>) => models.map((m) => m.model)

describe("Harness.models keeps a model list per harness, provider and environment", () => {
  it.effect(
    "past its 5 minutes the list is served at once while one refresh lists again, shared by slow readers",
    () => {
      const fake = lister((n) => (n === 1 ? "0 millis" : "1 second"))

      return Effect.gen(function* () {
        const harness = yield* Harness.Service
        assert.deepStrictEqual(names((yield* harness.models("pi", null)).models), ["model-1"])
        yield* TestClock.adjust("5 minutes")

        const readers = yield* Effect.all(
          [1, 2, 3].map(() => harness.models("pi", null)),
          { concurrency: "unbounded" },
        )

        assert.deepStrictEqual(
          readers.map((r) => names(r.models)),
          [["model-1"], ["model-1"], ["model-1"]],
        )
        yield* Effect.promise(async () => {
          for (let i = 0; i < 200 && fake.spawned.length < 2; i++)
            await new Promise((resolve) => setTimeout(resolve, 5))
        })
        assert.strictEqual(fake.spawned.length, 2)
        yield* TestClock.adjust("1 second")
        assert.deepStrictEqual(names((yield* harness.models("pi", null)).models), ["model-2"])
        assert.strictEqual(fake.spawned.length, 2)
      }).pipe(Effect.provide(fake.layer))
    },
  )

  it.effect("a 33rd environment evicts the oldest list: reading it again lists again and waits", () => {
    const fake = lister(() => "0 millis")

    return Effect.gen(function* () {
      const harness = yield* Harness.Service

      for (let job = 0; job <= 32; job++) yield* harness.models("pi", null, { JOB: String(job) })
      assert.strictEqual(fake.spawned.length, 33)
      const again = yield* Effect.forkChild(harness.models("pi", null, { JOB: "0" }))
      assert.deepStrictEqual(names((yield* Fiber.join(again)).models), ["model-34"])
      assert.strictEqual(fake.spawned.length, 34)
    }).pipe(Effect.provide(fake.layer))
  })
})
