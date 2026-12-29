import { assert, describe, it } from "@effect/vitest"
import { VERSION } from "@vibest/cli/fakes/fakes"
import { IrohNet, RELAY } from "@vibest/cli/fakes/iroh-fakes"
import { entryOn, failureTag, repoStack } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { PIPE_BASE, pipeHttpClient } from "@vibest/client/pipe"
import { InviteCode } from "@vibest/core/environment/invite-code"
import { newUuid } from "@vibest/core/fakes/ids"
import { until } from "@vibest/core/fakes/observe"
import { GENERATION, peerHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { VIA_HEADER, viaOf } from "@vibest/schema/headers"
import { Layout } from "@vibest/schema/layout"
import type { Server } from "@vibest/schema/server"
import { Guests } from "@vibest/server/environment/guests"
import { Iroh } from "@vibest/server/environment/iroh"
import { Effect, Exit, Fiber, FileSystem, Schema } from "effect"
import { HttpClientRequest } from "effect/http"
import { TestClock } from "effect/testing"

type Stack = Effect.Success<ReturnType<typeof repoStack>>

const NAME = Environment.Name.make("mb")
const stackOn = (net: IrohNet) => repoStack(undefined, { iroh: net.bind })
const invite = (on: Stack) => on.cli(on.raw["server.environment"]["environment.invite"]())
const listed = (on: Stack) => on.cli(on.raw["server.environment"]["environment.list"]({}))

const add = (on: Stack, code: string, name = NAME) =>
  on.cli(on.raw["server.environment"]["environment.add"]({ payload: { name, target: { type: "iroh", code } } }))

const revoke = (on: Stack, environmentId: Environment.Id) =>
  on.cli(on.raw["server.environment"]["environment.revoke"]({ params: { environmentId } }))

const paired = Effect.gen(function* () {
  const net = new IrohNet()
  const a = yield* stackOn(net)
  const b = yield* stackOn(net)
  const { code } = yield* invite(b)
  yield* add(a, code)

  return { net, a, b, code, peer: InviteCode.decode(code)! }
})

const useRelays = (on: Stack, ...relays: ReadonlyArray<string>) =>
  on.run(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      yield* fs.writeFileString((yield* Layout).config, JSON.stringify({ relays }))
    }),
  )

const keyOf = (fill: number) => new Uint8Array(32).fill(fill)

const stranger = (net: IrohNet, fill = 7) => net.bind({ secretKey: keyOf(fill), relays: [] })

const redeemAs = (
  endpoint: Iroh.Endpoint,
  invite: InviteCode.Invite,
  input: { readonly environmentId?: string; readonly generation?: number; readonly secret?: string } = {},
) =>
  Effect.gen(function* () {
    const connection = yield* endpoint.connect(invite, "redeem")
    const socket = yield* connection.socket
    const reader = yield* socket.reader
    const writer = yield* socket.writer
    const asked = { secret: invite.secret, environmentId: newUuid(), name: "x", generation: GENERATION, ...input }

    return yield* writer.write(`${JSON.stringify(asked)}\n`).pipe(
      Effect.andThen(Iroh.readLine(reader)),
      Effect.flatMap(Schema.decodeUnknownEffect(Iroh.Redeemed)),
      Effect.map((answer) => answer.type),
      Effect.catch(() => Effect.map(connection.closed, ({ refused }) => (refused ? "closed" : "lost"))),
    )
  }).pipe(Effect.scoped)

describe("environments added by an invite code", () => {
  it.effect("an invite pairs two environments and is spent; the target shows no key or relay", () =>
    Effect.gen(function* () {
      const { net, a, b, code } = yield* paired
      const [environment] = (yield* listed(a)).data
      assert.deepInclude(environment, { environmentId: b.id, name: NAME, status: "connected" })
      assert.deepStrictEqual(environment!.target, { type: "iroh" })
      const [guest] = (yield* until(listed(b), ({ guests }) => guests[0]?.connected === true)).guests
      assert.strictEqual(guest!.environmentId, a.id)
      const c = yield* stackOn(net)
      const refused = yield* Effect.flip(add(c, code))
      assert.strictEqual(refused._tag, "EnvironmentUnavailable")
      assert.include(refused.message, "used, expired or wrong")
      assert.strictEqual(failureTag(yield* Effect.exit(add(a, code))), "EnvironmentAlreadyAdded")
      assert.strictEqual(failureTag(yield* Effect.exit(add(c, code.slice(0, 60)))), "EnvironmentFailed")
    }).pipe(Effect.provide(services)),
  )

  it.effect("iroh starts only for a guest, a live invite or an environment added by code", () =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const b = yield* stackOn(net)
      yield* listed(b)
      assert.lengthOf(net.bound, 0)
      yield* invite(b)
      assert.lengthOf(net.bound, 1)
    }).pipe(Effect.provide(services)),
  )

  it.effect("a guest is served only what names it in via, including server.stop and environment.invite", () =>
    Effect.gen(function* () {
      const { net, b, peer } = yield* paired
      const guestId = Environment.Id.make(newUuid())
      const endpoint = yield* stranger(net)
      const { code } = yield* invite(b)
      assert.strictEqual(yield* redeemAs(endpoint, InviteCode.decode(code)!, { environmentId: guestId }), "accepted")
      const connection = yield* endpoint.connect(peer, "pipe")
      const http = yield* Effect.flatMap(connection.socket, pipeHttpClient)

      const status = (method: "GET" | "POST", path: string, headers: Readonly<Record<string, string>>) =>
        http
          .execute(HttpClientRequest.make(method)(`${PIPE_BASE}${path}`).pipe(HttpClientRequest.setHeaders(headers)))
          .pipe(Effect.map((response) => response.status))

      const calls = [
        ["POST", "/api/server/stop"],
        ["POST", "/api/environment/invite"],
        ["POST", "/api/remote/hello"],
        ["GET", "/api/environment"],
      ] as const

      const other = newUuid()

      for (const [method, path] of calls)
        for (const headers of [
          {},
          peerHeaders(other),
          { ...peerHeaders(guestId), [VIA_HEADER]: `${viaOf(guestId)}, ${viaOf(other)}` },
        ])
          assert.strictEqual(yield* status(method, path, headers), 403, path)
      assert.strictEqual(yield* status("POST", "/api/environment/invite", peerHeaders(guestId)), 403)
      assert.strictEqual(yield* status("GET", "/api/server/ping", {}), 200)
    }).pipe(Effect.provide(services)),
  )

  it.effect("a key that is no guest is closed before any request, and accepting goes on", () =>
    Effect.gen(function* () {
      const { net, b, peer } = yield* paired
      const endpoint = yield* stranger(net)
      const connection = yield* endpoint.connect(peer, "pipe")
      assert.isTrue((yield* connection.closed).refused)
      assert.strictEqual(yield* redeemAs(endpoint, peer), "closed")
      const { code } = yield* invite(b)
      assert.strictEqual(yield* redeemAs(endpoint, InviteCode.decode(code)!), "accepted")
    }).pipe(Effect.provide(services)),
  )

  it.effect("a code needs its secret, its time and the same generation; a refused try does not spend it", () =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const b = yield* stackOn(net)
      const endpoint = yield* stranger(net)
      const live = InviteCode.decode((yield* invite(b)).code)!
      assert.strictEqual(yield* redeemAs(endpoint, live, { secret: "00".repeat(32) }), "closed")
      assert.strictEqual(yield* redeemAs(endpoint, live, { generation: GENERATION + 1 }), "mismatch")
      assert.strictEqual(yield* redeemAs(endpoint, live), "accepted")
      const late = InviteCode.decode((yield* invite(b)).code)!
      yield* TestClock.adjust(Guests.INVITE_TTL)
      assert.strictEqual(yield* redeemAs(yield* stranger(net, 8), late), "closed")
    }).pipe(Effect.provide(services)),
  )

  it.effect("a guest's key and UUID stay together until it is revoked", () =>
    Effect.gen(function* () {
      const { net, a, b, peer } = yield* paired
      const { code } = yield* invite(b)
      const live = InviteCode.decode(code)!
      assert.strictEqual(yield* redeemAs(yield* stranger(net), live, { environmentId: a.id }), "refused")
      yield* revoke(b, a.id)
      assert.strictEqual(yield* redeemAs(yield* stranger(net), live, { environmentId: a.id }), "accepted")
      assert.strictEqual(live.publicKey, peer.publicKey)
    }).pipe(Effect.provide(services)),
  )

  it.effect("two environments can invite each other", () =>
    Effect.gen(function* () {
      const { a, b } = yield* paired
      yield* add(b, (yield* invite(a)).code)

      for (const [on, other] of [
        [a, b],
        [b, a],
      ] as const) {
        const { data, guests } = yield* until(listed(on), ({ guests }) => guests[0]?.connected === true)
        assert.deepInclude(data[0], { environmentId: other.id, status: "connected" })
        assert.deepInclude(guests[0], { environmentId: other.id, name: NAME })
      }
    }).pipe(Effect.provide(services)),
  )

  it.effect("an environment that is only reached by a code may not come in: revoking it ends its way in alone", () =>
    Effect.gen(function* () {
      const { a, b } = yield* paired
      yield* add(b, (yield* invite(a)).code)
      yield* until(listed(b), ({ guests }) => guests[0]?.connected === true)
      yield* revoke(b, a.id)
      const [lost] = (yield* until(listed(a), ({ data }) => data[0]?.status !== "connected")).data
      assert.include(lost!.why ?? "", "no longer accepts this environment")
      const { data, guests } = yield* listed(b)
      assert.lengthOf(guests, 0)
      assert.deepInclude(data[0], { environmentId: a.id, status: "connected" })
    }).pipe(Effect.provide(services)),
  )

  it.effect("one UUID has one key and one key one UUID, among guests and added environments together", () =>
    Effect.gen(function* () {
      const { net, a, b, peer } = yield* paired
      const ofA = InviteCode.decode((yield* invite(a)).code)!
      const otherKey = "ff".repeat(32)
      const otherId = Environment.Id.make(newUuid())
      const { relay } = peer

      for (const [environmentId, publicKey] of [
        [b.id, otherKey],
        [otherId, peer.publicKey],
      ] as const)
        assert.isFalse(yield* a.db.remote.addGuest({ environmentId, publicKey, name: "x" }))

      for (const [environmentId, publicKey] of [
        [a.id, otherKey],
        [otherId, ofA.publicKey],
      ] as const) {
        const target = { type: "iroh" as const, publicKey, relay }
        assert.isUndefined(yield* b.db.remote.addEnvironment({ name: NAME, target, environmentId }))
        const code = InviteCode.encode({ ...ofA, environmentId, publicKey })
        assert.strictEqual(failureTag(yield* Effect.exit(add(b, code))), "EnvironmentFailed")
      }

      assert.strictEqual(yield* redeemAs(yield* stranger(net), ofA, { environmentId: b.id }), "refused")
      assert.strictEqual((yield* add(b, InviteCode.encode(ofA))).environment.environmentId, a.id)
    }).pipe(Effect.provide(services)),
  )

  it.effect("an environment that answers with another UUID than the code names is not saved", () =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const a = yield* stackOn(net)
      const b = yield* stackOn(net)
      const live = InviteCode.decode((yield* invite(b)).code)!
      const code = InviteCode.encode({ ...live, environmentId: Environment.Id.make(newUuid()) })
      const refused = yield* Effect.flip(add(a, code))
      assert.strictEqual(refused._tag, "EnvironmentFailed")
      assert.include(refused.message, `answers as ${b.id}`)
      assert.lengthOf((yield* listed(a)).data, 0)
    }).pipe(Effect.provide(services)),
  )

  it.effect("with relays set, a peer on another relay is not dialed, on redeeming or reconnecting", () =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const a = yield* stackOn(net)
      const b = yield* stackOn(net)
      yield* useRelays(a, "https://own.example/")
      const { code } = yield* invite(b)
      const refused = yield* Effect.flip(add(a, code))
      assert.strictEqual(refused._tag, "EnvironmentUnavailable")
      assert.include(refused.message, `its relay ${RELAY} is not in "relays"`)
      const target = InviteCode.address(InviteCode.decode(code)!)
      yield* a.db.remote.addEnvironment({ name: NAME, target, environmentId: b.id })

      const again = yield* a.cli(
        a.raw["server.environment"]["environment.connect"]({ params: { environmentId: b.id } }),
      )

      assert.strictEqual(again.status, "unreachable")
      assert.include(again.why ?? "", `its relay ${RELAY} is not in "relays"`)
      assert.lengthOf(net.dialed, 0)
    }).pipe(Effect.provide(services)),
  )

  it.effect.each([
    ["https://own.example/iroh", "https://own.example/iroh", true],
    ["https://own.example/iroh", "https://OWN.example.:443/iroh/", true],
    ["https://own.example.", "https://own.example", true],
    [undefined, "https://own.example/iroh", true],
    ["https://own.example/iroh", "https://own.example/other", false],
    ["https://own.example/iroh", "https://other.example/iroh", false],
  ] as const)("with relays %s, a peer on %s is dialed: %s", ([ours, theirs, dialed]) =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const a = yield* stackOn(net)
      const b = yield* stackOn(net)

      if (ours !== undefined) yield* useRelays(a, ours)
      yield* useRelays(b, theirs)
      const { code } = yield* invite(b)
      assert.match(InviteCode.decode(code)!.relay, /\/$/)
      assert.strictEqual(Exit.isSuccess(yield* Effect.exit(add(a, code))), dialed)
      assert.strictEqual(net.dialed.length > 0, dialed)
    }).pipe(Effect.provide(services)),
  )

  it.effect("revoke closes the connection at once and refuses the next one", () =>
    Effect.gen(function* () {
      const { a, b } = yield* paired
      yield* until(listed(b), ({ guests }) => guests[0]?.connected === true)
      assert.strictEqual((yield* revoke(b, a.id)).environmentId, a.id)
      assert.lengthOf((yield* listed(b)).guests, 0)
      const [lost] = (yield* until(listed(a), ({ data }) => data[0]?.status !== "connected")).data
      assert.strictEqual(lost!.status, "unreachable")
      assert.include(lost!.why ?? "", "no longer accepts this environment")
      assert.strictEqual(failureTag(yield* Effect.exit(revoke(b, a.id))), "GuestNotFound")
    }).pipe(Effect.provide(services)),
  )

  it.effect("the environment that has the code upgrades this one; nobody here can call server.upgrade", () =>
    Effect.gen(function* () {
      const net = new IrohNet()
      const asked: Array<Server.UpgradeInput> = []
      const a = yield* stackOn(net)

      const b = yield* repoStack(undefined, {
        iroh: net.bind,
        version: "0.0.0-alpha",
        upgrade: (input) => Effect.sync(() => void asked.push(input)),
      })

      yield* add(a, (yield* invite(b)).code)
      const payload = { version: VERSION, restartAgents: false }
      const refused = yield* Effect.flip(b.cli(b.raw["server.server"]["server.upgrade"]({ payload })))
      assert.strictEqual(refused._tag, "Forbidden")
      assert.lengthOf(asked, 0)

      const upgrading = yield* Effect.forkChild(
        a.cli(
          a.raw["server.environment"]["environment.upgrade"]({
            params: { environmentId: b.id },
            payload: { restartAgents: false },
          }),
        ),
      )

      yield* until(
        Effect.sync(() => asked.length),
        (count) => count === 1,
      )
      yield* Fiber.interrupt(upgrading)
      assert.deepStrictEqual(asked, [payload])
    }).pipe(Effect.provide(services)),
  )

  it.effect("an agent session can neither invite, revoke nor upgrade", () =>
    Effect.gen(function* () {
      const { a, b } = yield* paired
      const { asEntry } = yield* entryOn(b)
      const environments = b.raw["server.environment"]
      const refused = yield* Effect.flip(asEntry(environments["environment.invite"]()))
      assert.strictEqual(refused._tag, "Forbidden")
      assert.deepInclude(refused, { actionBy: "user" })
      assert.strictEqual(
        failureTag(
          yield* Effect.exit(asEntry(environments["environment.revoke"]({ params: { environmentId: a.id } }))),
        ),
        "Forbidden",
      )

      const upgrade = environments["environment.upgrade"]({
        params: { environmentId: a.id },
        payload: { restartAgents: true },
      })

      const notStarted = yield* Effect.flip(asEntry(upgrade))
      assert.strictEqual(notStarted._tag, "Forbidden")
      assert.include(notStarted.message, "only the user may start it")
      assert.lengthOf((yield* listed(b)).guests, 1)
    }).pipe(Effect.provide(services)),
  )
})
