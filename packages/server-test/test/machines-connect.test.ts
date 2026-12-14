import { assert, describe, it } from "@effect/vitest"
import { twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { Environments } from "@vibest/core/environment/environments"
import { until } from "@vibest/core/fakes/observe"
import { Effect } from "effect"

describe("environment.connect", () => {
  it.live("connects at once leave one supervisor, which environment remove stops", () =>
    Effect.gen(function* () {
      const { net, a, b } = yield* twoMachines()
      net.fail("b-host", 255, "ssh: connect to host b-host port 22: Connection refused")
      yield* net.cutAll("b-host")
      yield* until(
        a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )
      net.route("b-host", b.layout.socket)

      const environments = yield* a.run(Environments.Service)

      const all = yield* Effect.all(
        Array.from({ length: 8 }, () => environments.connect(b.id)),
        { concurrency: "unbounded" },
      )

      assert.deepStrictEqual(
        all.map((m) => m.status),
        Array.from({ length: 8 }, () => "connected"),
      )
      yield* a.cli(a.raw["server.environment"]["environment.remove"]({ params: { environmentId: b.id } }))
      const dialed = net.argv.length
      yield* Effect.sleep("300 millis")
      assert.strictEqual(net.open("b-host"), 0)
      assert.strictEqual(net.argv.length, dialed)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
