import { assert, describe, it } from "@effect/vitest"
import { Config } from "@vibest/core/config"
import { Layout } from "@vibest/schema/layout"
import { Effect, FileSystem, Fiber, Layer, Path, Queue, Stream } from "effect"
import { TestClock } from "effect/testing"

const HOME = "/home/vibest"

const memoryConfig = Effect.gen(function* () {
  const events = yield* Queue.unbounded<FileSystem.WatchEvent>()
  let text = "{}"

  const fs = FileSystem.makeNoop({
    readFileString: () => Effect.sync(() => text),
    watch: () => Stream.fromQueue(events),
  })

  const write = (next: string) =>
    Effect.andThen(
      Effect.sync(() => (text = next)),
      // oxlint-disable-next-line anti-slop-effect/no-manual-tagged-construction -- FileSystem.WatchEvent has no constructor
      Queue.offer(events, { _tag: "Update", path: "vibest.json" }),
    )

  const layer = Config.layer.pipe(
    Layer.provide(Layer.effect(Layout, Layout.make(HOME))),
    Layer.provide(Layer.succeed(FileSystem.FileSystem, fs)),
    Layer.provide(Path.layer),
  )

  return { write, layer }
})

describe("Config", () => {
  it("accepts a positive whole message limit and names invalid values while restoring the default", () => {
    const valid = Config.merge(Config.empty, { kind: "text", text: '{"maxMessagesPerTurn":1}' })
    assert.strictEqual(valid.maxMessagesPerTurn, 1)
    assert.isEmpty(valid.problems)
    assert.strictEqual(Config.merge(valid, { kind: "text", text: "{}" }).maxMessagesPerTurn, 3)

    for (const value of [0, -1, 1.5, "2", null, true]) {
      const text = JSON.stringify({ maxMessagesPerTurn: value, defaultVibestAgent: "general" })
      const loaded = Config.merge(valid, { kind: "text", text })
      assert.strictEqual(loaded.maxMessagesPerTurn, 3)
      assert.strictEqual(loaded.defaultVibestAgent, "general")
      assert.match(loaded.problems.join(), /maxMessagesPerTurn: expected a positive integer/)
    }
  })

  it("a broken key or an unreadable file keeps the last valid value of each key", () => {
    const valid = Config.merge(Config.empty, {
      kind: "text",
      text: '{ "plugins": ["./a.ts"], "concurrency": [{ "max": 2 }], "defaultVibestHarness": "pi", "defaultVibestAgent": "general" }',
    })

    const brokenKey = Config.merge(valid, { kind: "text", text: '{ "plugins": 4, "concurrency": [{ "max": 3 }] }' })

    assert.deepStrictEqual(brokenKey.plugins, ["./a.ts"])
    assert.deepStrictEqual(brokenKey.concurrency, [{ max: 3 }])
    assert.isTrue(brokenKey.problems.some((problem) => problem.includes("last valid list is kept")))
    assert.strictEqual(brokenKey.defaultVibestHarness, undefined)
    assert.strictEqual(
      Config.merge(valid, { kind: "text", text: '{ "defaultVibestHarness": "" }' }).defaultVibestHarness,
      "pi",
    )
    assert.strictEqual(
      Config.merge(valid, { kind: "text", text: '{ "defaultVibestAgent": 1 }' }).defaultVibestAgent,
      "general",
    )

    const unparsable = Config.merge(valid, { kind: "text", text: "{ /* never" })

    assert.deepStrictEqual(unparsable.plugins, ["./a.ts"])
    assert.strictEqual(unparsable.defaultVibestHarness, "pi")
    assert.strictEqual(unparsable.unreadable, "unclosed comment")
    assert.deepStrictEqual(Config.merge(valid, { kind: "missing" }), Config.empty)
  })

  it.effect("a change to vibest.json publishes the newly read config", () =>
    Effect.gen(function* () {
      const memory = yield* memoryConfig

      yield* Effect.gen(function* () {
        const config = yield* Config.Service
        assert.deepStrictEqual(yield* config.current, Config.empty)
        const next = yield* config.changes.pipe(Stream.take(1), Stream.runCollect, Effect.forkChild)
        yield* Effect.yieldNow
        yield* memory.write('{ "defaultVibestHarness": "pi" }')
        yield* TestClock.adjust(Config.DEBOUNCE)
        const [loaded] = yield* Fiber.join(next)
        assert.strictEqual(loaded?.defaultVibestHarness, "pi")
      }).pipe(Effect.provide(memory.layer))
    }),
  )
})
