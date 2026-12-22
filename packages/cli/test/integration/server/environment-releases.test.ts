import { assert, describe, it } from "@effect/vitest"
import { VERSION } from "@vibest/cli/fakes/fakes"
import { MB, Net, ssh } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { newUuid } from "@vibest/core/fakes/ids"
import { joinVirtual, untilVirtual } from "@vibest/core/fakes/observe"
import { RemoteStore } from "@vibest/core/remote/store"
import { GENERATION } from "@vibest/protocol/protocol"
import { Environment, EnvironmentUpgradeFailed } from "@vibest/schema/environment"
import { ENVIRONMENT_ID_HEADER } from "@vibest/schema/headers"
import type { Server } from "@vibest/schema/server"
import { Effect } from "effect"
import { HttpServerResponse } from "effect/http"

import { fakeRemoteSocket, irohOver, makeStack } from "./remote-fixture.ts"

describe("M12 different releases", () => {
  it.effect(
    "a B on another generation is needs_upgrade naming the side to update, a call to it fails with that note and reaches nothing there, and A reconnects by itself once B matches",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* makeStack(net)
        const id = newUuid()
        let reached = 0

        const b = (generation: number, version: string) =>
          fakeRemoteSocket({
            id,
            generation,
            version,
            events: true,
            harness: () => {
              reached++

              return HttpServerResponse.empty()
            },
          })

        const [same, newer, older] = yield* Effect.all([
          b(GENERATION, "0.0.2-dev"),
          b(GENERATION + 1, "99.0.0"),
          b(GENERATION - 1, "0.0.0-alpha"),
        ])

        const mb = a.cli(a.raw["server.environment"]["environment.list"]({})).pipe(Effect.map((page) => page.data[0]))

        const runsOn = (socket: string) =>
          Effect.sync(() => net.route("b-host", socket)).pipe(Effect.andThen(net.cutAll("b-host")))

        const listedAs = (status: string, why = "") =>
          untilVirtual(mb, (row) => row?.status === status && (row.why ?? "").includes(why))

        net.route("b-host", same.socket)
        yield* a.cli(a.raw["server.environment"]["environment.add"]({ payload: { name: MB, target: ssh("b-host") } }))
        yield* listedAs("connected")

        yield* runsOn(newer.socket)
        yield* listedAs("needs_upgrade", "update this environment (vibest upgrade)")

        yield* runsOn(older.socket)
        const advice = `run vibest environment upgrade ${id}`
        yield* listedAs("needs_upgrade", advice)

        const refused = yield* withHeaders(
          a.raw["server.harness"]["harness.get"]({ params: { harness: "pi" }, responseMode: "response-only" }),
          { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: id },
        )

        assert.strictEqual(refused.status, 409)
        assert.include(yield* refused.text, advice)
        assert.strictEqual(reached, 0, "the refused call reached B")

        yield* runsOn(same.socket)
        yield* listedAs("connected")
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("environment.upgrade moves a B on another generation to A's version and reconnects", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* makeStack(net, [], irohOver(net, "b-host"))
      const asked: Array<Server.UpgradeInput> = []
      let refuse: string | undefined = "no space left"
      let replaces = true
      let hello: Effect.Effect<void> = Effect.void

      const b = {
        id: newUuid(),
        hello: Effect.suspend(() => hello),
        generation: GENERATION - 1,
        version: "0.0.0-alpha",
        events: true,
        upgrade: (input: Server.UpgradeInput): Effect.Effect<void, EnvironmentUpgradeFailed> =>
          Effect.suspend(() => {
            asked.push(input)

            if (refuse !== undefined) return Effect.fail(new EnvironmentUpgradeFailed({ message: refuse }))

            if (replaces) Object.assign(b, { version: input.version, generation: GENERATION })

            return Effect.void
          }),
      }

      net.route("b-host", (yield* fakeRemoteSocket(b)).socket)
      const environmentId = Environment.Id.make(b.id)
      const overSsh = Environment.Id.make(newUuid())
      yield* a.run(
        Effect.flatMap(RemoteStore.Service, (store) =>
          Effect.andThen(
            store.addEnvironment({
              name: MB,
              target: { type: "iroh", publicKey: "b".repeat(64), relay: "https://relay.example/" },
              environmentId,
            }),
            store.addEnvironment({ name: Environment.Name.make("mc"), target: ssh("c-host"), environmentId: overSsh }),
          ),
        ),
      )

      const upgradeOf = (environmentId: Environment.Id) =>
        a.cli(
          a.raw["server.environment"]["environment.upgrade"]({
            params: { environmentId },
            payload: { restartAgents: true },
          }),
        )

      const upgrade = upgradeOf(environmentId)
      assert.include((yield* Effect.flip(upgradeOf(overSsh))).message, "mc was added over SSH")

      const failed = yield* Effect.flip(upgrade)
      assert.strictEqual(failed._tag, "EnvironmentUpgradeFailed")
      assert.include(failed.message, "mb: no space left")
      refuse = undefined
      assert.deepInclude(yield* upgrade, { environmentId, status: "connected", version: VERSION })
      assert.deepStrictEqual(asked, [
        { version: VERSION, restartAgents: true },
        { version: VERSION, restartAgents: true },
      ])
      replaces = false
      b.version = "0.0.0-alpha"
      assert.include((yield* joinVirtual(Effect.flip(upgrade))).message, "the upgrade of mb is not confirmed")
      replaces = true
      hello = Effect.never
      const unconnected = yield* joinVirtual(Effect.flip(upgrade))
      assert.strictEqual(unconnected._tag, "EnvironmentUpgradeFailed")
      assert.include(unconnected.message, `mb runs vibest ${VERSION}, but the connection to it is not confirmed`)
      assert.include(unconnected.message, "upgrade.log in the vibest home of mb")
      b.version = "99.0.0"
      assert.include((yield* Effect.flip(upgrade)).message, "run vibest upgrade here")
      assert.lengthOf(asked, 4)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
