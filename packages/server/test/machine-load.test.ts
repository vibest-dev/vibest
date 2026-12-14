import { assert, describe, it } from "@effect/vitest"
import { database, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { SessionStore } from "@vibest/core/session/store"
import { HostSample, Load } from "@vibest/server/environment/load"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"

const live = "ses_aaaaaaaaaaaa0000000000000A"
const archived = "ses_bbbbbbbbbbbb0000000000000B"
const idle = "ses_cccccccccccc0000000000000C"
const second = "ses_dddddddddddd0000000000000D"

const host = Layer.succeed(HostSample, {
  read: Effect.succeed({ cpu: { count: 1, utilization: null }, memory: { total: 1, available: 1 } }),
})

describe("Environment.Load", () => {
  it.effect(
    "counts the open execution of each session that has not ended: not a finished one, and not one left by an archived session",
    () =>
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const project = yield* projectOf("load")

        for (const id of [live, archived, idle, second]) yield* sessionStore.insertSession(session(id), project)
        yield* sessionStore.closeExecution(live, (yield* sessionStore.startExecution(live, 5)).execution, "completed")
        yield* sessionStore.startExecution(live, 10)
        yield* sessionStore.startExecution(second, 10)
        yield* sessionStore.startExecution(archived, 10)
        yield* sessionStore.archive(archived)
        const load = yield* Load.Service
        assert.strictEqual((yield* load.read()).executions.working, 2)

        yield* sessionStore.archive(second)
        yield* TestClock.adjust("5 seconds")
        assert.strictEqual((yield* load.read()).executions.working, 1)
      }).pipe(Effect.provide(Load.layer.pipe(Layer.provideMerge(database(memorySqlOnly)), Layer.provide(host)))),
  )
})
