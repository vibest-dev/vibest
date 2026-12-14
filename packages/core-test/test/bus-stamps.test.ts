import { assert, describe, it } from "@effect/vitest"
import { Bus, RuntimeReset } from "@vibest/core/bus"
import { open } from "@vibest/core/database/migration"
import { Projectors } from "@vibest/core/reactor"
import { EnvironmentEvent } from "@vibest/schema/environment-event"
import { ProjectEvent } from "@vibest/schema/project-event"
import { memorySqlOnly, memorySqlite } from "@vibest/testkit/bun"
import { testIdentity } from "@vibest/testkit/unit-helpers"
import { Cause, Deferred, Effect, Exit, Fiber, Layer, PubSub } from "effect"
import { SecureRandom } from "effect/crypto"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const memory = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const opened = Effect.gen(function* () {
  yield* open(testIdentity.id)

  return { bus: yield* Bus.Service, sql: yield* SqlClient.SqlClient }
})

const rowsOf = <A extends object>(sql: SqlClient.SqlClient, query: string) => sql.unsafe<A>(query)

describe("bus stamps", () => {
  it.effect("only a fresh log draws a UUID; a failed draw leaves no partial baseline", () => {
    const draws: number[] = []

    const random = Layer.succeed(
      SecureRandom.SecureRandom,
      SecureRandom.make((size) => {
        draws.push(size)

        if (draws.length === 1) throw new Error("entropy unavailable")

        return new Uint8Array(size).fill(255)
      }),
    )

    return Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const failed = yield* Effect.exit(open(testIdentity.id))
      assert.isTrue(Exit.isFailure(failed) && Cause.hasDies(failed.cause))
      assert.deepStrictEqual(yield* sql`SELECT name FROM sqlite_master WHERE type = 'table'`, [])
      yield* open(testIdentity.id)
      yield* open(testIdentity.id)
      const [row] = yield* sql<{ value: string }>`SELECT value FROM kv WHERE key = 'event_log'`
      assert.strictEqual(row!.value, "ffffffff-ffff-4fff-bfff-ffffffffffff")
      assert.deepStrictEqual(draws, [16, 16])
    }).pipe(Effect.provide([memorySqlOnly, random]))
  })

  it.effect("a pending change ID does not let another batch pass its committed event", () =>
    Effect.gen(function* () {
      const pending = yield* Deferred.make<void>()
      const resume = yield* Deferred.make<void>()
      const later = yield* Deferred.make<void>()
      let draw = 0

      const random = Layer.succeed(SecureRandom.SecureRandom, {
        ...SecureRandom.make((size) => new Uint8Array(size)),
        randomBytes: (size) =>
          Effect.gen(function* () {
            const n = ++draw

            if (n === 2) {
              yield* Deferred.succeed(pending, undefined)
              yield* Deferred.await(resume)
            }

            if (n === 3) yield* Deferred.succeed(later, undefined)

            return new Uint8Array(size).fill(n)
          }),
      })

      const layer = Projectors.replay.pipe(Layer.provideMerge([memorySqlOnly, random]))
      const { bus } = yield* opened.pipe(Effect.provideContext(yield* Layer.build(layer)))
      const events = yield* bus.subscribe()

      const first = yield* Effect.forkChild(
        bus.publish(ProjectEvent.Created, { projectId: "prj_1111111111110000000000000P", repositories: [] }),
      )

      yield* Deferred.await(pending)
      const second = yield* Effect.forkChild(bus.publish(RuntimeReset, { runtime: "test" }))
      yield* Deferred.await(later)
      yield* Deferred.succeed(resume, undefined)
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      assert.deepStrictEqual(
        (yield* PubSub.takeAll(events)).map((event) => event.type),
        ["project.created", "project.changed", "runtime.reset"],
      )
    }).pipe(Effect.scoped),
  )

  it.effect(
    "events stamped by the clock are strictly later than the one before, even when the clock stands or steps back",
    () =>
      Effect.gen(function* () {
        const { bus, sql } = yield* opened
        yield* TestClock.setTime(1000)
        yield* bus.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id })
        yield* bus.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id })
        yield* TestClock.setTime(900)
        yield* bus.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id })
        yield* TestClock.setTime(2000)
        yield* bus.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id })
        yield* bus.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id }, { at: 50 })
        yield* bus.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id })
        assert.deepStrictEqual(
          (yield* rowsOf<{ created: number }>(sql, "SELECT created FROM event ORDER BY position")).map(
            (row) => row.created,
          ),
          [1000, 1001, 1002, 2000, 50, 2001],
        )
      }).pipe(Effect.provide(memory())),
  )

  it.effect("a restarted bus stamps after the last event in the opened", () =>
    Effect.gen(function* () {
      const { bus, sql } = yield* opened
      yield* TestClock.setTime(5000)
      yield* bus.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id })
      yield* TestClock.setTime(4000)
      const restarted = yield* Bus.Service.pipe(Effect.provide(Layer.fresh(Projectors.replay)))
      yield* restarted.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id })
      assert.deepStrictEqual(
        (yield* rowsOf<{ created: number }>(sql, "SELECT created FROM event ORDER BY position")).map(
          (row) => row.created,
        ),
        [5000, 5001],
      )
    }).pipe(Effect.provide(memory())),
  )

  it.effect("a restarted bus stamps after the latest stamp in the opened, not after the newest event", () =>
    Effect.gen(function* () {
      const { bus, sql } = yield* opened
      yield* TestClock.setTime(1000)
      yield* bus.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id })
      yield* TestClock.setTime(900)
      yield* bus.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id }, { at: 900 })
      const restarted = yield* Bus.Service.pipe(Effect.provide(Layer.fresh(Projectors.replay)))
      yield* restarted.publish(EnvironmentEvent.Connected, { environmentId: testIdentity.id })
      assert.deepStrictEqual(
        (yield* rowsOf<{ created: number }>(sql, "SELECT created FROM event ORDER BY position")).map(
          (row) => row.created,
        ),
        [1000, 900, 1001],
      )
    }).pipe(Effect.provide(memory())),
  )
})
