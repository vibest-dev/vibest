import { assert, describe, it } from "@effect/vitest"
import { Bus, type BusEvent } from "@vibest/core/bus"
import { hereIdentity, noHostEnv, noTerminalProcesses } from "@vibest/core/fakes/harnesses"
import { unusedRuntime } from "@vibest/core/fakes/runtime"
import { memoryBus } from "@vibest/core/fakes/sqlite"
import { Runtimes } from "@vibest/core/runtime/registry"
import { Runtime as RuntimeApi } from "@vibest/plugin/builtin"
import { Effect, Fiber, Layer, Queue, Ref, Stream } from "effect"
import { TestClock } from "effect/testing"

const layer = Runtimes.layer.pipe(
  Layer.provideMerge(memoryBus),
  Layer.provide(noHostEnv),
  Layer.provide(noTerminalProcesses),
  Layer.provide(hereIdentity),
)

const follow = (events: Stream.Stream<RuntimeApi.RuntimeEvent>) =>
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const runtimes = yield* Runtimes.Service
    const seen = yield* Queue.unbounded<BusEvent>()
    yield* bus.subscribe().pipe(
      Effect.flatMap((subscription) =>
        Stream.fromSubscription(subscription).pipe(Stream.runForEach((event) => Queue.offer(seen, event))),
      ),
      Effect.forkScoped,
    )
    yield* Effect.yieldNow
    yield* runtimes.transform((editor) => editor.add(unusedRuntime("fake", undefined, { events })))

    return seen
  })

describe("a runtime's events stream", () => {
  it.effect("publishes the runtime's status only once the subscription is acquired, however late", () =>
    Effect.gen(function* () {
      const runtime = yield* RuntimeApi.makeEvents({ status: "online" })
      const acquired = yield* Ref.make(false)

      const events = Effect.sleep("5 seconds").pipe(
        Effect.andThen(Ref.set(acquired, true)),
        Effect.as(runtime.events),
        Stream.unwrap,
      )

      const seen = yield* follow(events)
      yield* TestClock.adjust("4 seconds")
      assert.strictEqual((yield* Queue.clear(seen)).length, 0)
      yield* TestClock.adjust("1 second")
      assert.strictEqual((yield* Queue.take(seen)).type, "runtime.changed")
      assert.isTrue(yield* Ref.get(acquired))
      yield* runtime.publish({ type: "status", terminal: { id: "t1" }, status: "idle" })
      assert.strictEqual((yield* Queue.take(seen)).type, "terminal.state")
    }).pipe(Effect.provide(layer)),
  )

  it.effect("after output a failure waits the first delay again, and a failure without output waits longer", () =>
    Effect.gen(function* () {
      const attempts = yield* Ref.make(0)

      const events = Effect.gen(function* () {
        const attempt = yield* Ref.updateAndGet(attempts, (n) => n + 1)

        return attempt === 2
          ? Stream.die("closed")
          : Stream.succeed<RuntimeApi.RuntimeEvent>({ type: "runtime", status: { status: "online" } }).pipe(
              Stream.concat(Stream.die("closed")),
            )
      }).pipe(Stream.unwrap)

      yield* follow(events)
      const count = Ref.get(attempts)
      yield* Effect.yieldNow
      assert.strictEqual(yield* count, 1)
      yield* TestClock.adjust("999 millis")
      assert.strictEqual(yield* count, 1)
      yield* TestClock.adjust("1 millis")
      assert.strictEqual(yield* count, 2)
      yield* TestClock.adjust("1999 millis")
      assert.strictEqual(yield* count, 2)
      yield* TestClock.adjust("1 millis")
      assert.strictEqual(yield* count, 3)
      yield* TestClock.adjust("999 millis")
      assert.strictEqual(yield* count, 3)
      yield* TestClock.adjust("1 millis")
      assert.strictEqual(yield* count, 4)
    }).pipe(Effect.provide(layer)),
  )

  it.effect("a status change updates the table and publishes one runtime.changed; the same status publishes none", () =>
    Effect.gen(function* () {
      const runtime = yield* RuntimeApi.makeEvents({ status: "offline", reason: "not started" })
      const seen = yield* follow(runtime.events)
      const runtimes = yield* Runtimes.Service
      const changed = Effect.map(Queue.take(seen), (event) => (event.type === "runtime.changed" ? event.data : event))
      const rt = runtimes.find("fake")!

      assert.deepInclude(yield* changed, { runtime: "fake", status: "offline", reason: "not started" })
      assert.deepStrictEqual(
        (yield* runtimes.statuses).map((row) => row.status),
        [{ status: "offline", reason: "not started" }],
      )
      const refused = yield* Effect.forkChild(Effect.flip(runtimes.online(rt)))
      yield* TestClock.adjust("3 seconds")
      assert.strictEqual((yield* Fiber.join(refused)).message, "the runtime fake is offline (not started)")

      yield* runtime.status({ status: "online" })
      assert.deepInclude(yield* changed, { runtime: "fake", status: "online" })
      assert.deepStrictEqual(yield* runtimes.here, [{ runtime: "fake", status: "online" }])
      yield* runtimes.online(rt)

      yield* runtime.status({ status: "online" })
      yield* runtime.status({ status: "offline", reason: "stopped" })
      assert.deepInclude(yield* changed, { runtime: "fake", status: "offline", reason: "stopped" })
      assert.deepStrictEqual(yield* runtimes.here, [{ runtime: "fake", status: "offline", reason: "stopped" }])
    }).pipe(Effect.provide(layer)),
  )

  it.effect("the launch check waits for a runtime whose first status is not known yet", () =>
    Effect.gen(function* () {
      const runtime = yield* RuntimeApi.makeEvents({ status: "online" })
      const events = Effect.sleep("1 second").pipe(Effect.as(runtime.events), Stream.unwrap)
      const runtimes = yield* Runtimes.Service
      yield* runtimes.transform((editor) =>
        editor.add(unusedRuntime("late", undefined, { events, recheck: () => runtime.recheck })),
      )
      const checked = yield* Effect.forkChild(runtimes.online(runtimes.find("late")!))
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(checked)
    }).pipe(Effect.provide(layer)),
  )

  it.effect("the launch check asks an offline runtime to look again and takes the server that came back", () =>
    Effect.gen(function* () {
      const runtime = yield* RuntimeApi.makeEvents({ status: "offline", reason: "no server answers" })
      const runtimes = yield* Runtimes.Service
      yield* runtimes.transform((editor) =>
        editor.add(
          unusedRuntime("back", undefined, {
            events: runtime.events,
            recheck: () => runtime.status({ status: "online" }),
          }),
        ),
      )
      yield* Effect.yieldNow
      yield* runtimes.online(runtimes.find("back")!)
    }).pipe(Effect.provide(layer)),
  )

  it.effect("the launch check waits out a restart reported as offline then online, with no recheck", () =>
    Effect.gen(function* () {
      const runtime = yield* RuntimeApi.makeEvents({ status: "online" })
      const seen = yield* follow(runtime.events)
      const runtimes = yield* Runtimes.Service
      yield* Queue.take(seen)
      yield* runtime.status({ status: "offline", reason: "herdr session default restarted" })
      yield* Queue.take(seen)
      const checked = yield* Effect.forkChild(runtimes.online(runtimes.find("fake")!))
      yield* Effect.yieldNow
      yield* runtime.status({ status: "online" })
      yield* Fiber.join(checked)
    }).pipe(Effect.provide(layer)),
  )

  it.effect("the launch check fails after a short wait when the runtime stays offline", () =>
    Effect.gen(function* () {
      const runtime = yield* RuntimeApi.makeEvents({ status: "offline", reason: "no server answers" })
      const runtimes = yield* Runtimes.Service
      yield* runtimes.transform((editor) =>
        editor.add(unusedRuntime("down", undefined, { events: runtime.events, recheck: () => runtime.recheck })),
      )
      yield* Effect.yieldNow
      const checked = yield* Effect.forkChild(Effect.flip(runtimes.online(runtimes.find("down")!)))
      yield* TestClock.adjust("3 seconds")
      assert.strictEqual((yield* Fiber.join(checked)).message, "the runtime down is offline (no server answers)")
    }).pipe(Effect.provide(layer)),
  )
})
