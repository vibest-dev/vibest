import { assert, describe, it } from "@effect/vitest"
import { Config } from "@vibest/core/config"
import { databaseWithBusAndSql, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { until } from "@vibest/core/fakes/observe"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { KeepAwake } from "@vibest/core/session/keep-awake"
import { SessionStore } from "@vibest/core/session/store"
import { Effect, Layer, PubSub, Stream } from "effect"

const one = "ses_aaaaaaaaaaaa0000000000000A"
const two = "ses_bbbbbbbbbbbb0000000000000B"

const awakeWorld = Effect.gen(function* () {
  const spawner = FakeSpawner.make((call) => ({ exitCode: Effect.never, pid: 100 + Number(call.args.at(-1)) }))
  const changes = yield* PubSub.unbounded<Config.Loaded>()
  let current = Config.empty

  const config = Layer.succeed(
    Config.Service,
    Config.Service.of({ current: Effect.sync(() => current), changes: Stream.fromPubSub(changes) }),
  )

  const layer = KeepAwake.layer.pipe(
    Layer.provide([Layer.succeed(KeepAwake.Command, { argv: ["caffeinate", "-i", "-w", "7"] }), config, spawner.layer]),
    Layer.provideMerge(databaseWithBusAndSql(memorySqlOnly)),
  )

  return {
    layer,
    calls: spawner.calls,
    set: (keepAwake: boolean) =>
      Effect.suspend(() => {
        current = { ...Config.empty, keepAwake }

        return PubSub.publish(changes, current)
      }),
    holds: (expected: boolean) =>
      until(
        Effect.sync(() => spawner.alive(107)),
        (alive) => alive === expected,
      ),
  }
})

describe("KeepAwake", () => {
  it.effect("holds one assertion while a session works, and lets go when each one waits or has ended", () =>
    Effect.gen(function* () {
      const world = yield* awakeWorld

      yield* Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const project = yield* projectOf("awake")

        for (const id of [one, two]) yield* sessionStore.insertSession(session(id), project)
        yield* world.holds(false)

        const first = (yield* sessionStore.startExecution(one, 10)).execution
        yield* world.holds(true)
        const second = (yield* sessionStore.startExecution(two, 10)).execution
        yield* sessionStore.closeExecution(one, first, "completed")
        yield* world.holds(true)
        assert.deepStrictEqual(
          world.calls.map((call) => call.line),
          ["caffeinate -i -w 7"],
        )

        yield* sessionStore.setStatus(two, "blocked")
        yield* world.holds(false)
        yield* sessionStore.setStatus(two, "working")
        yield* world.holds(true)
        yield* sessionStore.closeExecution(two, second, "completed")
        yield* world.holds(false)
      }).pipe(Effect.provide(world.layer))
    }),
  )

  it.effect("keepAwake false lets go without a restart", () =>
    Effect.gen(function* () {
      const world = yield* awakeWorld

      yield* Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        yield* sessionStore.insertSession(session(one), yield* projectOf("awake"))
        yield* sessionStore.startExecution(one, 10)
        yield* world.holds(true)
        yield* world.set(false)
        yield* world.holds(false)
      }).pipe(Effect.provide(world.layer))
    }),
  )
})
