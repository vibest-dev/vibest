import { assert, describe, it } from "@effect/vitest"
import { until } from "@vibest/testkit/fakes"
import { MB, twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Effect } from "effect"

describe("M10 a session reads the machines", () => {
  it.effect("a session on A lists the machines and reads mb's load, with the user's answer", () =>
    Effect.gen(function* () {
      const { a, b, asEntry } = yield* twoMachines()
      const list = a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))

      const [listed] = yield* until(asEntry(list), (rows) => rows[0]?.status === "connected")

      assert.deepStrictEqual(yield* asEntry(list), yield* a.cli(list))
      assert.strictEqual(listed!.machineId, b.id)

      const load = yield* asEntry(a.raw["server.machine"]["experimental.machine.load"]({ query: { machine: MB } }))

      assert.isAbove(load.cpu.count, 0)
      assert.isAbove(load.memory.total, 0)
      assert.isAbove(
        (yield* asEntry(a.raw["server.machine"]["experimental.machine.load"]({ query: {} }))).memory.total,
        0,
      )
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
