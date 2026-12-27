import { assert, describe, it } from "@effect/vitest"
import { MB, Net, ssh, twoMachines } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { Environments } from "@vibest/core/environment/environments"
import { newUuid } from "@vibest/core/fakes/ids"
import { until, untilVirtual } from "@vibest/core/fakes/observe"
import { GENERATION } from "@vibest/protocol/protocol"
import { Effect, Exit, Scope } from "effect"

import { fakeRemoteSocket, makeStack } from "./remote-fixture.ts"

const upgradedBehindOneSsh = Effect.gen(function* () {
  const net = new Net()
  const a = yield* makeStack(net)
  const old = yield* Scope.make()
  const id = newUuid()
  const release = (version: string) => fakeRemoteSocket({ id, version, generation: GENERATION, events: true })
  const { socket, remoteId } = yield* release("0.0.9").pipe(Scope.provide(old))
  net.route("b-host", socket)
  yield* a.cli(a.raw["server.environment"]["environment.add"]({ payload: { name: MB, target: ssh("b-host") } }))

  const listed = a.cli(a.raw["server.environment"]["environment.list"]({})).pipe(Effect.map((page) => page.data[0]!))

  assert.deepInclude(yield* listed, { status: "connected", version: "0.0.9" })
  net.route("b-host", (yield* release("0.0.10")).socket)
  yield* Scope.close(old, Exit.void)

  return { a, net, listed, remoteId }
})

describe("environment.connect", () => {
  it.effect(
    "a B whose vibestd was replaced is not connected from that moment, and connect returns its new version",
    () =>
      Effect.gen(function* () {
        const { a, net, listed, remoteId } = yield* upgradedBehindOneSsh
        yield* until(listed, (row) => row.status === "connecting")
        assert.strictEqual(net.open("b-host"), 1)

        const now = yield* a.cli(
          a.raw["server.environment"]["environment.connect"]({ params: { environmentId: remoteId } }),
        )

        assert.deepInclude(now, { status: "connected", version: "0.0.10" })
        assert.deepInclude(yield* listed, { status: "connected", version: "0.0.10" })
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a B whose vibestd was replaced shows its new version without a command", () =>
    Effect.gen(function* () {
      const { listed } = yield* upgradedBehindOneSsh
      yield* untilVirtual(listed, (row) => row.status === "connected" && row.version === "0.0.10")
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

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
