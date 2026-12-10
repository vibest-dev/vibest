import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { installBaseline } from "@vibest/core/database/migration"
import { Projectors } from "@vibest/core/reactor"
import { MachineEvent } from "@vibest/schema/machine-event"
import { memorySqlite } from "@vibest/testkit/bun"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const memory = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const opened = Effect.gen(function* () {
  yield* installBaseline

  return { bus: yield* Bus.Service, sql: yield* SqlClient.SqlClient }
})

const rowsOf = <A extends object>(sql: SqlClient.SqlClient, query: string) => sql.unsafe<A>(query)

describe("bus stamps", () => {
  it.effect(
    "events stamped by the clock are strictly later than the one before, even when the clock stands or steps back",
    () =>
      Effect.gen(function* () {
        const { bus, sql } = yield* opened
        yield* TestClock.setTime(1000)
        yield* bus.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" })
        yield* bus.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" })
        yield* TestClock.setTime(900)
        yield* bus.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" })
        yield* TestClock.setTime(2000)
        yield* bus.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" })
        yield* bus.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" }, { at: 50 })
        yield* bus.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" })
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
      yield* bus.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" })
      yield* TestClock.setTime(4000)
      const restarted = yield* Bus.Service.pipe(Effect.provide(Layer.fresh(Projectors.replay)))
      yield* restarted.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" })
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
      yield* bus.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" })
      yield* TestClock.setTime(900)
      yield* bus.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" }, { at: 900 })
      const restarted = yield* Bus.Service.pipe(Effect.provide(Layer.fresh(Projectors.replay)))
      yield* restarted.publish(MachineEvent.Connected, { machineId: "m1", name: "mb" })
      assert.deepStrictEqual(
        (yield* rowsOf<{ created: number }>(sql, "SELECT created FROM event ORDER BY position")).map(
          (row) => row.created,
        ),
        [1000, 900, 1001],
      )
    }).pipe(Effect.provide(memory())),
  )
})
