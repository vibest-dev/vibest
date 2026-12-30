import { assert, describe, it } from "@effect/vitest"
import { type Line, LineFailed, lineLayer, redeemOver } from "@vibest/app-api/line"
import { IrohNet, RELAY } from "@vibest/cli/fakes/iroh-fakes"
import { failureTag, repoStack } from "@vibest/cli/fakes/machines-fakes"
import { asCli, asEntry, client } from "@vibest/cli/fakes/rpc-helpers"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { PIPE_BASE } from "@vibest/client/pipe"
import { InviteCode } from "@vibest/core/environment/invite-code"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { GENERATION } from "@vibest/protocol/protocol"
import { Device } from "@vibest/schema/device"
import { DeviceLink } from "@vibest/schema/device-link"
import { Environment } from "@vibest/schema/environment"
import { AUTHORIZATION_HEADER, bearer, ENVIRONMENT_ID_HEADER, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import { Guests } from "@vibest/server/environment/guests"
import { Iroh } from "@vibest/server/environment/iroh"
import * as TcpListener from "@vibest/server/tcp-listener"
import { Context, Effect, Fiber, Layer, Logger, Schema, Stream } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { TestClock } from "effect/testing"

import { servedWithTcp } from "./http-fixture.ts"

type Stack = Effect.Success<ReturnType<typeof repoStack>>

const REFUSED = "closed (code 403)"
const phoneKey = (fill: number) => new Uint8Array(32).fill(fill)

const phoneOf = (endpoint: Iroh.Endpoint) => ({
  publicKey: endpoint.publicKey,
  dial: (peer: DeviceLink.Peer, protocol: Iroh.Protocol) =>
    Effect.gen(function* () {
      const connection = yield* endpoint.connect({ publicKey: peer.publicKey, relay: peer.relays[0]! }, protocol)
      const socket = yield* connection.socket
      const reader = yield* Effect.orDie(socket.reader)
      const writer = yield* socket.writer
      const context = yield* Effect.context()
      const run = Effect.runPromiseWith(context)

      return {
        read: () => run(Effect.map(reader.pull, ([bytes]) => (bytes instanceof Uint8Array ? bytes : new Uint8Array()))),
        write: (bytes) => run(writer.write(bytes)),
        closed: () => run(Effect.map(connection.closed, ({ refused, message }) => (refused ? REFUSED : message))),
        close: () => undefined,
      } satisfies Line
    }).pipe(Effect.mapError(({ message }) => new LineFailed({ message }))),
})

const phoneOn = (net: IrohNet, fill: number) => Effect.map(net.bind({ secretKey: phoneKey(fill), relays: [] }), phoneOf)

type Phone = Effect.Success<ReturnType<typeof phoneOn>>

const redeem = (phone: Phone, link: DeviceLink.Link, secret = link.secret) =>
  redeemOver(phone.dial(link, "redeem"), { secret, name: "Phone" })

const invite = (on: Stack) => on.cli(on.raw["server.environment"]["environment.invite"]())
const listed = (on: Stack) => on.cli(on.raw["server.device"]["device.list"]()).pipe(Effect.map(({ data }) => data))
const linkFrom = (on: Stack) => Effect.map(invite(on), ({ url }) => DeviceLink.decode(url!)!)

describe("a phone", () => {
  it.live("comes in once with the link, calls and listens with its key, and is out as soon as it is removed", () => {
    const logs: Array<unknown> = []
    const net = new IrohNet()

    return Effect.scoped(
      Effect.gen(function* () {
        const info = yield* TcpListener.Service
        const raw = yield* client
        const repo = yield* makeRepository
        const user = yield* asCli(raw, repo)
        const agent = yield* asEntry(raw, repo)

        assert.strictEqual(
          failureTag(yield* Effect.exit(agent["server.environment"]["environment.invite"]())),
          "Forbidden",
        )
        assert.strictEqual(failureTag(yield* Effect.exit(agent["server.device"]["device.list"]())), "Forbidden")
        assert.strictEqual(
          failureTag(
            yield* Effect.exit(
              agent["server.device"]["device.add"]({ payload: { publicKey: "00".repeat(32), name: "iPad" } }),
            ),
          ),
          "Forbidden",
        )
        assert.lengthOf(net.bound, 0)

        const { url } = yield* user["server.environment"]["environment.invite"]()
        const link = DeviceLink.decode(url!)!
        assert.deepStrictEqual(link.relays, [RELAY])
        const phone = yield* phoneOn(net, 5)
        const other = yield* phoneOn(net, 6)

        const http = (from: Phone) =>
          Effect.map(Layer.build(lineLayer(from.dial(link, "pipe"))), (context) =>
            Context.get(context, HttpClient.HttpClient),
          )

        const call = (from: HttpClient.HttpClient, path: string, headers: Readonly<Record<string, string>> = {}) =>
          from.execute(
            HttpClientRequest.get(`${PIPE_BASE}${path}`).pipe(
              HttpClientRequest.setHeaders({ [PROTOCOL_HEADER]: String(PROTOCOL), ...headers }),
            ),
          )

        assert.strictEqual((yield* Effect.flip(redeem(phone, link, "0".repeat(32))))._tag, "LineRefused")
        const { deviceId } = yield* redeem(phone, link)
        assert.strictEqual((yield* Effect.flip(redeem(other, link)))._tag, "LineRefused")
        const mine = yield* http(phone)
        assert.strictEqual((yield* call(yield* http(other), "/api/session")).status, 401)
        assert.strictEqual((yield* call(mine, "/api/session")).status, 200)

        assert.strictEqual(
          (yield* call(mine, "/api/session", { [AUTHORIZATION_HEADER]: bearer("x"), origin: "http://evil.example" }))
            .status,
          200,
        )

        const opened = yield* mine.execute(
          HttpClientRequest.post(`${PIPE_BASE}/api/web`).pipe(
            HttpClientRequest.setHeader(PROTOCOL_HEADER, String(PROTOCOL)),
            HttpClientRequest.bodyJsonUnsafe({ next: "/" }),
          ),
        )

        assert.strictEqual(opened.status, 403)
        const web = yield* user["server.web"]["web.open"]({ payload: { next: "/" } })
        const entered = yield* call(mine, web.url.slice(info.url.length))
        assert.strictEqual(entered.status, 401)
        assert.notProperty(entered.headers, "set-cookie")
        const events = yield* call(mine, "/api/event")
        const listening = yield* Effect.forkChild(Stream.runDrain(events.stream).pipe(Effect.exit))

        const { data } = yield* user["server.device"]["device.list"]()
        assert.lengthOf(data, 1)
        assert.deepInclude(data[0], { deviceId, name: "Phone", connected: true })
        assert.lengthOf((yield* user["server.environment"]["environment.list"]({})).guests, 0)
        const remove = user["server.device"]["device.remove"]({ params: { deviceId } })
        assert.deepStrictEqual(yield* remove, { deviceId, name: "Phone" })
        assert.strictEqual(failureTag(yield* Effect.exit(remove)), "DeviceNotFound")
        yield* Fiber.join(listening)
        yield* until(
          call(mine, "/api/session").pipe(
            Effect.map(({ status }) => status),
            Effect.orElseSucceed(() => 0),
          ),
          (status) => status === 401,
        )
        assert.strictEqual((yield* call(yield* http(phone), "/api/session")).status, 401)
        assert.strictEqual((yield* Effect.flip(redeem(phone, link)))._tag, "LineRefused")

        const written = JSON.stringify(logs)

        for (const secret of [link.secret, info.token]) assert.notInclude(written, secret)
      }),
    ).pipe(
      Effect.provide(servedWithTcp({ iroh: net.bind })),
      Effect.provide(Logger.layer([Logger.make((entry) => void logs.push([entry.message, entry.cause.toString()]))])),
    )
  })

  it.effect("the two codes of an invite end together, and a computer is a device like a phone", () =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const a = yield* repoStack(undefined, { iroh: net.bind })
      const b = yield* repoStack(undefined, { iroh: net.bind })
      const phone = yield* phoneOn(net, 5)

      const add = (code: string) =>
        a.cli(
          a.raw["server.environment"]["environment.add"]({
            payload: { name: Environment.Name.make("mb"), target: { type: "iroh", code } },
          }),
        )

      const first = yield* invite(b)
      yield* redeem(phone, DeviceLink.decode(first.url!)!)
      assert.include((yield* Effect.flip(add(first.code))).message, "used, expired or wrong")

      const second = yield* invite(b)
      const link = DeviceLink.decode(second.url!)!
      assert.notStrictEqual(link.secret, InviteCode.decode(second.code)!.secret)
      yield* add(second.code)
      assert.strictEqual((yield* Effect.flip(redeem(phone, link)))._tag, "LineRefused")
      const devices = Effect.map(listed(b), (data) => data.map(({ deviceId, name }) => [name, deviceId === a.id]))
      const held = ["Phone", false]
      assert.deepStrictEqual(yield* devices, [["test-host", true], held])
      yield* b.cli(b.raw["server.device"]["device.remove"]({ params: { deviceId: a.id } }))
      assert.deepStrictEqual(yield* devices, [held])
      assert.lengthOf((yield* b.cli(b.raw["server.environment"]["environment.list"]({}))).guests, 0)
    }).pipe(Effect.provide(services)),
  )

  it.effect("a code ends after 10 minutes", () =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const b = yield* repoStack(undefined, { iroh: net.bind })
      const old = yield* linkFrom(b)
      yield* TestClock.adjust("6 minutes")
      const fresh = yield* linkFrom(b)
      yield* TestClock.adjust("4 minutes")
      const phone = yield* phoneOn(net, 5)
      assert.strictEqual((yield* Effect.flip(redeem(phone, old)))._tag, "LineRefused")
      yield* redeem(phone, fresh)
    }).pipe(Effect.provide(services)),
  )

  it.effect("a phone stays while it is used and ends 30 days after its last use", () =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const b = yield* repoStack(undefined, { iroh: net.bind })
      const link = yield* linkFrom(b)
      const phone = yield* phoneOn(net, 5)
      yield* redeem(phone, link)
      const usedAt = (yield* listed(b))[0]!.usedAt!
      yield* TestClock.adjust("20 days")
      const line = yield* phone.dial(link, "pipe")
      yield* until(listed(b), ([device]) => device!.usedAt! > usedAt)
      yield* TestClock.adjust("20 days")
      assert.lengthOf(yield* listed(b), 1)
      yield* TestClock.adjust(Guests.DEVICE_IDLE)
      assert.lengthOf(yield* listed(b), 0)
      assert.strictEqual(yield* Effect.promise(() => line.closed()), REFUSED)
    }).pipe(Effect.provide(services)),
  )

  it.live("a phone registers and removes its push address without changing device.list", () => {
    const net = new IrohNet()

    return Effect.scoped(
      Effect.gen(function* () {
        const raw = yield* client
        const repo = yield* makeRepository
        const user = yield* asCli(raw, repo)
        const { url } = yield* user["server.environment"]["environment.invite"]()
        const link = DeviceLink.decode(url!)!
        const phone = yield* phoneOn(net, 5)
        const { deviceId } = yield* redeem(phone, link)

        const mine = yield* Effect.map(Layer.build(lineLayer(phone.dial(link, "pipe"))), (context) =>
          Context.get(context, HttpClient.HttpClient),
        )

        const missing = Environment.Id.make("99999999-9999-4999-8999-999999999999")

        const push = {
          type: "apns" as const,
          token: "a3f90123456789abcdef0123456789abcdef0123456789abcdef0123456789ab",
          publicKey: "Qw9LmFlmUUWmsbonQCRIe9ZvA6LdV313U8aNfX0AwAw=",
        }

        const set = (id: Environment.Id) =>
          mine.execute(
            HttpClientRequest.put(`${PIPE_BASE}/api/device/${id}/push`).pipe(
              HttpClientRequest.setHeader(PROTOCOL_HEADER, String(PROTOCOL)),
              HttpClientRequest.bodyJsonUnsafe(push),
            ),
          )

        const remove = (id: Environment.Id) =>
          mine.execute(
            HttpClientRequest.delete(`${PIPE_BASE}/api/device/${id}/push`).pipe(
              HttpClientRequest.setHeader(PROTOCOL_HEADER, String(PROTOCOL)),
            ),
          )

        assert.strictEqual((yield* set(missing)).status, 404)
        assert.strictEqual((yield* remove(missing)).status, 404)

        const registered = yield* set(deviceId)
        assert.strictEqual(registered.status, 200)
        assert.deepStrictEqual(yield* registered.json, { deviceId, name: "Phone" })

        const { data } = yield* user["server.device"]["device.list"]()
        assert.lengthOf(data, 1)
        assert.deepInclude(data[0], { deviceId, name: "Phone" })
        assert.notProperty(data[0], "pushToken")
        assert.notProperty(data[0], "pushPublicKey")

        const removed = yield* remove(deviceId)
        assert.strictEqual(removed.status, 200)
        assert.deepStrictEqual(yield* removed.json, { deviceId, name: "Phone" })
      }),
    ).pipe(Effect.provide(servedWithTcp({ iroh: net.bind })))
  })

  it.live(
    "a connected phone adds a second device, which can then connect, and the same key twice keeps its id and updates its name",
    () => {
      const net = new IrohNet()

      return Effect.scoped(
        Effect.gen(function* () {
          const raw = yield* client
          const repo = yield* makeRepository
          const user = yield* asCli(raw, repo)

          const { url } = yield* user["server.environment"]["environment.invite"]()
          const link = DeviceLink.decode(url!)!
          const phone = yield* phoneOn(net, 5)
          const tablet = yield* phoneOn(net, 6)
          const first = yield* redeem(phone, link)

          const http = (from: Phone) =>
            Effect.map(Layer.build(lineLayer(from.dial(link, "pipe"))), (context) =>
              Context.get(context, HttpClient.HttpClient),
            )

          const mine = yield* http(phone)

          const sessions = (from: HttpClient.HttpClient) =>
            from.execute(
              HttpClientRequest.get(`${PIPE_BASE}/api/session`).pipe(
                HttpClientRequest.setHeader(PROTOCOL_HEADER, String(PROTOCOL)),
              ),
            )

          assert.strictEqual((yield* sessions(yield* http(tablet))).status, 401)

          const postDevice = (
            body: { readonly publicKey: string; readonly name: string },
            headers: Readonly<Record<string, string>> = {},
          ) =>
            mine.execute(
              HttpClientRequest.post(`${PIPE_BASE}/api/device`).pipe(
                HttpClientRequest.setHeaders({ [PROTOCOL_HEADER]: String(PROTOCOL), ...headers }),
                HttpClientRequest.bodyJsonUnsafe(body),
              ),
            )

          const add = (name: string, headers: Readonly<Record<string, string>> = {}) =>
            postDevice({ publicKey: tablet.publicKey, name }, headers)

          for (const badKey of ["not-a-key", "AA".repeat(32), "06".repeat(31)])
            assert.strictEqual((yield* postDevice({ publicKey: badKey, name: "iPad" })).status, 400)

          assert.lengthOf((yield* user["server.device"]["device.list"]()).data, 1)

          const forwarded = yield* add("iPad", {
            [ENVIRONMENT_ID_HEADER]: "99999999-9999-4999-8999-999999999999",
          })

          assert.strictEqual(forwarded.status, 403)

          const added = yield* add("iPad")
          assert.strictEqual(added.status, 200)
          const second = yield* Schema.decodeUnknownEffect(Device.Added)(yield* added.json)
          assert.strictEqual(second.environmentId, first.environmentId)
          assert.strictEqual(second.name, first.name)
          assert.notStrictEqual(second.deviceId, first.deviceId)

          const theirs = yield* http(tablet)
          assert.strictEqual((yield* sessions(theirs)).status, 200)

          const renamed = yield* add("Work iPad")
          assert.strictEqual(renamed.status, 200)
          assert.deepStrictEqual(yield* renamed.json, second)

          const { data } = yield* user["server.device"]["device.list"]()
          assert.lengthOf(data, 2)
          assert.deepInclude(
            data.find((device) => device.deviceId === second.deviceId),
            { deviceId: second.deviceId, name: "Work iPad", connected: true },
          )
          assert.strictEqual((yield* sessions(theirs)).status, 200)
        }),
      ).pipe(Effect.provide(servedWithTcp({ iroh: net.bind })))
    },
  )

  it.live("the first phone added without an invite starts listening, and fails cleanly when iroh cannot bind", () =>
    Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const raw = yield* client
          const repo = yield* makeRepository
          const user = yield* asCli(raw, repo)

          assert.strictEqual(
            failureTag(
              yield* Effect.exit(
                user["server.device"]["device.add"]({ payload: { publicKey: "05".repeat(32), name: "Phone" } }),
              ),
            ),
            "EnvironmentInviteFailed",
          )
          assert.lengthOf((yield* user["server.device"]["device.list"]()).data, 0)
        }),
      ).pipe(Effect.provide(servedWithTcp()))

      const net = new IrohNet()
      const servers: Array<Iroh.Endpoint> = []

      const capture: Iroh.Bind["Service"] = (options) =>
        Effect.tap(net.bind(options), (endpoint) => Effect.sync(() => void servers.push(endpoint)))

      yield* Effect.scoped(
        Effect.gen(function* () {
          const raw = yield* client
          const repo = yield* makeRepository
          const user = yield* asCli(raw, repo)
          assert.lengthOf(servers, 0)

          const phone = yield* phoneOn(net, 5)

          const added = yield* user["server.device"]["device.add"]({
            payload: { publicKey: phone.publicKey, name: "Phone" },
          })

          assert.lengthOf(servers, 1)
          const server = servers[0]!
          const peer: DeviceLink.Peer = { publicKey: server.publicKey, relays: [yield* server.relay] }

          const http = yield* Effect.map(Layer.build(lineLayer(phone.dial(peer, "pipe"))), (context) =>
            Context.get(context, HttpClient.HttpClient),
          )

          const response = yield* http.execute(
            HttpClientRequest.get(`${PIPE_BASE}/api/session`).pipe(
              HttpClientRequest.setHeader(PROTOCOL_HEADER, String(PROTOCOL)),
            ),
          )

          assert.strictEqual(response.status, 200)
          assert.deepInclude((yield* user["server.device"]["device.list"]()).data[0], {
            deviceId: added.deviceId,
            name: "Phone",
            connected: true,
          })
        }),
      ).pipe(Effect.provide(servedWithTcp({ iroh: capture })))
    }),
  )

  it.effect(
    "a linked computer's key cannot become a phone, a phone's key cannot link a computer, and ending the link leaves no access",
    () =>
      Effect.gen(function* () {
        const net = new IrohNet()
        const aEndpoints: Array<Iroh.Endpoint> = []

        const captureA: Iroh.Bind["Service"] = (options) =>
          Effect.tap(net.bind(options), (endpoint) => Effect.sync(() => void aEndpoints.push(endpoint)))

        const a = yield* repoStack(undefined, { iroh: captureA })
        const b = yield* repoStack(undefined, { iroh: net.bind })

        const invited = yield* invite(b)

        yield* a.cli(
          a.raw["server.environment"]["environment.add"]({
            payload: { name: Environment.Name.make("mb"), target: { type: "iroh", code: invited.code } },
          }),
        )

        const aEndpoint = aEndpoints[0]!

        assert.strictEqual(
          failureTag(
            yield* Effect.exit(
              b.cli(
                b.raw["server.device"]["device.add"]({ payload: { publicKey: aEndpoint.publicKey, name: "Phone" } }),
              ),
            ),
          ),
          "Forbidden",
        )

        const fresh = yield* linkFrom(b)
        assert.strictEqual((yield* Effect.flip(redeem(phoneOf(aEndpoint), fresh)))._tag, "LineRefused")
        assert.lengthOf(yield* listed(b), 1)

        yield* b.cli(b.raw["server.environment"]["environment.revoke"]({ params: { environmentId: a.id } }))
        assert.deepStrictEqual(yield* listed(b), [])

        const refused = yield* aEndpoint.connect({ publicKey: fresh.publicKey, relay: fresh.relays[0]! }, "pipe")
        assert.isTrue((yield* refused.closed).refused)

        const phoneEndpoint = yield* net.bind({ secretKey: phoneKey(5), relays: [] })

        yield* b.cli(
          b.raw["server.device"]["device.add"]({ payload: { publicKey: phoneEndpoint.publicKey, name: "Phone" } }),
        )

        const code = InviteCode.decode((yield* invite(b)).code)!
        const conn = yield* phoneEndpoint.connect({ publicKey: code.publicKey, relay: code.relay }, "redeem")
        const socket = yield* conn.socket
        const reader = yield* Effect.orDie(socket.reader)
        const writer = yield* socket.writer

        const line = yield* Schema.encodeEffect(Iroh.RedeemInput)({
          secret: code.secret,
          environmentId: a.id,
          name: "a",
          generation: GENERATION,
        })

        yield* writer.write(`${line}\n`)
        const answer = yield* Effect.flatMap(Iroh.readLine(reader), Schema.decodeUnknownEffect(Iroh.Redeemed))
        assert.strictEqual(answer.type, "refused")
        assert.isUndefined(
          yield* b.db.remote.addEnvironment({
            environmentId: a.id,
            name: Environment.Name.make("a"),
            target: { type: "iroh", publicKey: phoneEndpoint.publicKey, relay: RELAY },
          }),
        )
        assert.lengthOf((yield* b.cli(b.raw["server.environment"]["environment.list"]({}))).guests, 0)
      }).pipe(Effect.provide(services)),
  )
})
