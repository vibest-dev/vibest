import { assert, it } from "@effect/vitest"
import { SHUTDOWN_DEADLINE, SHUTDOWN_FLUSH } from "@vibest/client/client"
import { install } from "@vibest/server/shutdown-deadline"
import { Releases } from "@vibest/util/layer-node"
import { Console, Deferred, Duration, Effect, Queue, Stream } from "effect"
import { TestClock } from "effect/testing"

const fakeHost = Effect.gen(function* () {
  const signals = yield* Queue.unbounded<string>()
  const exits: Array<number> = []
  const host = { signals: Stream.fromQueue(signals), exit: (code: number) => Effect.sync(() => void exits.push(code)) }

  return { signals, exits, host }
})

it.effect("a signal arms the deadline, which exits 1 once the deadline and the flush pass", () =>
  Effect.gen(function* () {
    const { signals, exits, host } = yield* fakeHost
    yield* install(host, new Releases(), yield* Deferred.make<void>())
    yield* Queue.offer(signals, "SIGTERM")
    yield* TestClock.adjust(SHUTDOWN_DEADLINE)
    assert.deepStrictEqual(exits, [])
    yield* TestClock.adjust(Duration.sum(SHUTDOWN_FLUSH, Duration.millis(1)))
    assert.deepStrictEqual(exits, [1])
  }).pipe(Effect.scoped),
)

it.effect("a second signal during shutdown writes what is still releasing to stderr and exits 1 at once", () => {
  const stderr: Array<string> = []

  const console = {
    ...globalThis.console,
    error: (...args: ReadonlyArray<unknown>) => void stderr.push(args.join(" ")),
  }

  return Effect.gen(function* () {
    const { signals, exits, host } = yield* fakeHost
    const stop = yield* Deferred.make<void>()
    yield* install(host, new Releases(), stop)
    yield* Deferred.succeed(stop, undefined)
    yield* TestClock.adjust(Duration.millis(1))
    assert.deepStrictEqual(exits, [])
    yield* Queue.offer(signals, "SIGINT")
    yield* TestClock.adjust(Duration.millis(1))
    assert.deepStrictEqual(exits, [1])
    assert.deepStrictEqual(stderr, [
      "received SIGINT again during shutdown; exiting. Still releasing:\n  nothing tracked; the stuck finalizer is outside any LayerNode layer",
    ])
  }).pipe(Effect.scoped, Effect.provideService(Console.Console, console))
})
