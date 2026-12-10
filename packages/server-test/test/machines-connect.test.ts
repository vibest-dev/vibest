import { assert, describe, it } from "@effect/vitest"
import { Machines } from "@vibest/server/machine/machines"
import { until } from "@vibest/testkit/fakes"
import { twoMachines } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Effect } from "effect"

describe("machine.connect", () => {
  it.live("connects at once leave one supervisor, which machine remove stops", () =>
    Effect.gen(function* () {
      const { net, a, b } = yield* twoMachines()
      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")
      yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )
      net.route("b-host", b.layout.socket)

      const machines = yield* a.run(Machines.Service)

      const all = yield* Effect.all(
        Array.from({ length: 8 }, () => machines.connect("mb")),
        { concurrency: "unbounded" },
      )

      assert.deepStrictEqual(
        all.map((m) => m.status),
        Array.from({ length: 8 }, () => "connected"),
      )
      yield* a.cli(a.raw["server.machine"]["machine.remove"]({ params: { machine: "mb" } }))
      const dialed = net.argv.length
      yield* Effect.sleep("300 millis")
      assert.strictEqual(net.open("b-host"), 0)
      assert.strictEqual(net.argv.length, dialed)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
