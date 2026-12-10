import { assert, describe, it } from "@effect/vitest"
import { SessionStore } from "@vibest/core/session/store"
import { HostSample, Load } from "@vibest/server/machine/load"
import { projectOf } from "@vibest/testkit/fakes"
import { database, session } from "@vibest/testkit/unit-helpers"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

const live = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const archived = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const idle = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
const second = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"

const host = Layer.succeed(HostSample, {
  read: Effect.succeed({ cpu: { count: 1, utilization: null }, memory: { total: 1, available: 1 } }),
})

describe("Machine.Load", () => {
  it.effect(
    "counts the open execution of each session that has not ended: not a finished one, and not one left by an archived session",
    () =>
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const project = yield* projectOf("load")

        for (const id of [live, archived, idle, second]) yield* sessionStore.insertSession(session(id), project)
        yield* sessionStore.closeExecution(live, (yield* sessionStore.startExecution(live, 5)).execution, "succeeded")
        yield* sessionStore.startExecution(live, 10)
        yield* sessionStore.startExecution(second, 10)
        yield* sessionStore.startExecution(archived, 10)
        yield* sessionStore.archive(archived)
        const load = yield* Load.Service
        assert.strictEqual((yield* load.read()).executions.working, 2)

        yield* sessionStore.archive(second)
        yield* TestClock.adjust("5 seconds")
        assert.strictEqual((yield* load.read()).executions.working, 1)
      }).pipe(Effect.provide(Load.layer.pipe(Layer.provideMerge(database(":memory:")), Layer.provide(host)))),
  )
})
