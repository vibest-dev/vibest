import { assert, describe, it } from "@effect/vitest"
import { signInOver, lineLayer, type Line, LineFailed } from "@vibest/app-api/line"
import { IrohNet, RELAY } from "@vibest/cli/fakes/iroh-fakes"
import { repoStack } from "@vibest/cli/fakes/machines-fakes"
import { asCli, asEntry, client } from "@vibest/cli/fakes/rpc-helpers"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { PIPE_BASE } from "@vibest/client/pipe"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Device } from "@vibest/schema/device"
import { AUTHORIZATION_HEADER, bearer, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import { Iroh } from "@vibest/server/environment/iroh"
import * as TcpListener from "@vibest/server/tcp-listener"
import { Context, Effect, Fiber, Layer, Logger, Stream } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { TestClock } from "effect/testing"

import { servedWithTcp } from "./http-fixture.ts"

const REFUSED = "closed (code 403)"
const phoneKey = (fill: number) => new Uint8Array(32).fill(fill)

const phoneOn = (net: IrohNet, fill: number) =>
  Effect.map(net.bind({ secretKey: phoneKey(fill), relays: [] }), (endpoint) => ({
    dial: (peer: Device.Peer, protocol: Iroh.Protocol) =>
      Effect.gen(function* () {
        const connection = yield* endpoint.connect({ publicKey: peer.publicKey, relay: peer.relays[0] }, protocol)
        const socket = yield* connection.socket
        const reader = yield* Effect.orDie(socket.reader)
        const writer = yield* socket.writer
        const context = yield* Effect.context()
        const run = Effect.runPromiseWith(context)

        return {
          read: () =>
            run(Effect.map(reader.pull, ([bytes]) => (bytes instanceof Uint8Array ? bytes : new Uint8Array()))),
          write: (bytes) => run(writer.write(bytes)),
          closed: () => run(Effect.map(connection.closed, ({ refused, message }) => (refused ? REFUSED : message))),
          close: () => undefined,
        } satisfies Line
      }).pipe(Effect.mapError(({ message }) => new LineFailed({ message }))),
  }))

const forbidden = <A, E extends { readonly _tag: string }, R>(asked: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.flip(asked), ({ _tag }) => assert.strictEqual(_tag, "Forbidden"))

describe("a phone", () => {
  it.live("signs in once with the link, calls and listens with its key, and is out as soon as it is removed", () => {
    const logs: Array<unknown> = []
    const net = new IrohNet()

    return Effect.scoped(
      Effect.gen(function* () {
        const info = yield* TcpListener.Service
        const raw = yield* client
        const repo = yield* makeRepository
        const user = (yield* asCli(raw, repo))["server.device"]
        const agent = (yield* asEntry(raw, repo))["server.device"]

        yield* forbidden(agent["experimental.device.add"]())
        yield* forbidden(agent["experimental.device.list"]())
        yield* forbidden(
          agent["experimental.device.remove"]({ params: { deviceId: "dev_000000000001TestTestTestTe" } }),
        )
        assert.lengthOf(net.bound, 0)

        const { url } = yield* user["experimental.device.add"]()
        const link = Device.readLink(url)!
        assert.deepStrictEqual(link.relays, [RELAY])
        const phone = yield* phoneOn(net, 5)
        const other = yield* phoneOn(net, 6)

        const signIn = (from: typeof phone, code = link.code) =>
          signInOver(from.dial(link, "phoneSignIn"), { code, name: "Phone" })

        const http = (from: typeof phone) =>
          Effect.map(Layer.build(lineLayer(from.dial(link, "phone"))), (context) =>
            Context.get(context, HttpClient.HttpClient),
          )

        const call = (from: HttpClient.HttpClient, path: string, headers: Readonly<Record<string, string>> = {}) =>
          from.execute(
            HttpClientRequest.get(`${PIPE_BASE}${path}`).pipe(
              HttpClientRequest.setHeaders({ [PROTOCOL_HEADER]: String(PROTOCOL), ...headers }),
            ),
          )

        assert.strictEqual((yield* Effect.flip(signIn(phone, "0".repeat(32))))._tag, "LineRefused")
        const { deviceId } = yield* signIn(phone)
        assert.strictEqual((yield* Effect.flip(signIn(other)))._tag, "LineRefused")
        const mine = yield* http(phone)
        assert.strictEqual((yield* call(yield* http(other), "/api/session")).status, 401)
        assert.strictEqual((yield* call(mine, "/api/session")).status, 200)

        assert.strictEqual(
          (yield* call(mine, "/api/session", { [AUTHORIZATION_HEADER]: bearer("x"), origin: "http://evil.example" }))
            .status,
          200,
        )
        const events = yield* call(mine, "/api/event")
        const listening = yield* Effect.forkChild(Stream.runDrain(events.stream).pipe(Effect.exit))

        assert.deepInclude((yield* user["experimental.device.list"]()).data[0], { deviceId, name: "Phone" })
        yield* user["experimental.device.remove"]({ params: { deviceId } })
        yield* Fiber.join(listening)
        yield* until(
          call(mine, "/api/session").pipe(
            Effect.map(({ status }) => status),
            Effect.orElseSucceed(() => 0),
          ),
          (status) => status === 401,
        )

        const written = JSON.stringify(logs)

        for (const secret of [link.code, info.token]) assert.notInclude(written, secret)
      }),
    ).pipe(
      Effect.provide(servedWithTcp({ iroh: net.bind })),
      Effect.provide(Logger.layer([Logger.make((entry) => void logs.push([entry.message, entry.cause.toString()]))])),
    )
  })
})

describe("time", () => {
  it.effect("a code ends after 5 minutes", () =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const computer = yield* repoStack(undefined, { iroh: net.bind })
      const add = computer.cli(computer.raw["server.device"]["experimental.device.add"]())
      const old = Device.readLink((yield* add).url)!
      yield* TestClock.adjust("3 minutes")
      const fresh = Device.readLink((yield* add).url)!
      yield* TestClock.adjust("2 minutes")
      const phone = yield* phoneOn(net, 5)
      const signIn = (code: string) => signInOver(phone.dial(fresh, "phoneSignIn"), { code, name: "Phone" })
      assert.strictEqual((yield* Effect.flip(signIn(old.code)))._tag, "LineRefused")
      yield* signIn(fresh.code)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("a phone stays signed in while it is used and ends 30 days after its last use", () =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const computer = yield* repoStack(undefined, { iroh: net.bind })
      const { url } = yield* computer.cli(computer.raw["server.device"]["experimental.device.add"]())
      const listed = computer.cli(computer.raw["server.device"]["experimental.device.list"]())
      const link = Device.readLink(url)!
      const phone = yield* phoneOn(net, 5)
      yield* signInOver(phone.dial(link, "phoneSignIn"), { code: link.code, name: "Phone" })
      const { usedAt } = (yield* listed).data[0]!
      yield* TestClock.adjust("20 days")
      yield* phone.dial(link, "phone")
      yield* until(listed, ({ data }) => data[0]!.usedAt > usedAt)
      yield* TestClock.adjust("20 days")
      assert.lengthOf((yield* listed).data, 1)
      yield* TestClock.adjust("10 days")
      assert.lengthOf((yield* listed).data, 0)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
