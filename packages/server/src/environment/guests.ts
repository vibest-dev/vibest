import { HttpConnector } from "@vibest/client/client"
import { App } from "@vibest/core/app"
import { PlatformNode } from "@vibest/core/effect/platform"
import { InviteCode } from "@vibest/core/environment/invite-code"
import { Identity } from "@vibest/core/identity"
import { RemoteStore } from "@vibest/core/remote/store"
import { Forbidden } from "@vibest/protocol/errors"
import { GENERATION } from "@vibest/protocol/protocol"
import { Device, DeviceNotFound } from "@vibest/schema/device"
import { DeviceLink } from "@vibest/schema/device-link"
import { Environment, EnvironmentInviteFailed, GuestNotFound } from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Duration, Effect, Layer, Schema, Scope, Semaphore, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { Hex } from "effect/encoding"
import { HttpClient, HttpClientRequest } from "effect/http"

import { VibestApiTools } from "../codemode/vibest-api-tools.ts"
import { sameToken } from "../web-login.ts"
import { Iroh } from "./iroh.ts"
import { admitted, admittedDevice, servePipe } from "./serve-pipe.ts"

export * as Guests from "./guests.ts"

export const INVITE_TTL = Duration.minutes(10)
export const DEVICE_IDLE = Duration.days(30)
const USED_EVERY = Duration.days(1)
const SECRET_BYTES = 32
const DEVICE_SECRET_BYTES = 16
const HANDSHAKE_WAIT = Duration.seconds(10)
const RELAY_WAIT = Duration.seconds(20)

interface Invite {
  readonly environment: string
  readonly device: string
  readonly expiresAt: number
}

const RedeemInput = Schema.Union([Iroh.RedeemInput, Schema.fromJsonString(DeviceLink.RedeemInput)])
const Redeemed = Schema.Union([Iroh.Redeemed, Schema.fromJsonString(DeviceLink.Redeemed)])

const commandName = (name: string) => {
  const plain = name.replaceAll(/[^A-Za-z0-9._-]+/g, "-")

  return Schema.is(Environment.Name)(plain) ? plain : Environment.Name.make("peer")
}

const make = Effect.gen(function* () {
  const iroh = yield* Iroh.Service
  const remoteStore = yield* RemoteStore.Service
  const self = yield* Identity.Service
  const { version } = yield* App.Service
  const random = yield* SecureRandom.SecureRandom
  const connect = yield* HttpConnector.Service
  const http = connect((yield* Layout).socket)
  const scope = yield* Effect.scope
  const lock = yield* Semaphore.make(1)
  const listener = yield* Deferred.make<HttpClient.HttpClient>()
  const invites = new Set<Invite>()
  const live = new Map<string, Set<Iroh.Connection>>()
  let accepting = false

  const removing = Effect.fnUntraced(function* (
    remove: Effect.Effect<{ readonly publicKey: string; readonly name: string } | undefined>,
  ) {
    const removed = yield* remove

    if (removed !== undefined)
      yield* Effect.forEach([...(live.get(removed.publicKey) ?? [])], (connection) => connection.refuse("revoked"), {
        discard: true,
      })

    return removed
  })

  const phones = Effect.gen(function* () {
    const since = (yield* Clock.currentTimeMillis) - Duration.toMillis(DEVICE_IDLE)

    return yield* Effect.filter(yield* remoteStore.devices, ({ id, usedAt }) =>
      usedAt > since ? Effect.succeed(true) : Effect.as(removing(remoteStore.removeDevice(id)), false),
    )
  })

  const list = Effect.map(remoteStore.guests, (rows) =>
    rows.map(({ environmentId, name, publicKey, createdAt }) => ({
      environmentId,
      name,
      connected: live.has(publicKey),
      createdAt,
    })),
  )

  const devices = Effect.map(Effect.all([list, phones]), ([computers, rows]) => [
    ...computers.map(({ environmentId, ...computer }) => ({ deviceId: environmentId, ...computer })),
    ...rows.map(({ id, publicKey, name, createdAt, usedAt }) => ({
      deviceId: id,
      name,
      createdAt,
      usedAt,
      connected: live.has(publicKey),
    })),
  ])

  const access = Effect.fnUntraced(function* (publicKey: string) {
    const guest = (yield* remoteStore.guests).find((row) => row.publicKey === publicKey)

    if (guest !== undefined) return { admit: admitted(guest.environmentId), http }
    const device = (yield* phones).find((row) => row.publicKey === publicKey)

    if (device === undefined) return undefined

    if ((yield* Clock.currentTimeMillis) - device.usedAt >= Duration.toMillis(USED_EVERY))
      yield* remoteStore.deviceUsed(device.id)

    return { admit: admittedDevice, http: yield* Deferred.await(listener) }
  })

  const pipe = (connection: Iroh.Connection) =>
    Effect.gen(function* () {
      const { publicKey } = connection
      yield* Effect.acquireRelease(
        Effect.sync(() => live.set(publicKey, (live.get(publicKey) ?? new Set()).add(connection))),
        () =>
          Effect.sync(() => {
            const open = live.get(publicKey)
            open?.delete(connection)

            if (open?.size === 0) live.delete(publicKey)
          }),
      )
      const allowed = yield* access(publicKey)

      if (allowed === undefined) return yield* connection.refuse("not a guest")
      const socket = yield* connection.socket.pipe(Effect.timeout(HANDSHAKE_WAIT))
      yield* servePipe(socket, allowed.admit, allowed.http).pipe(Effect.raceFirst(connection.closed))
    })

  const invited = (code: "environment" | "device", secret: string) =>
    Effect.map(Clock.currentTimeMillis, (now) =>
      [...invites].find((invite) => invite.expiresAt > now && sameToken(invite[code], secret)),
    )

  const admitDevice = (device: Device.AddInput) =>
    Effect.map(remoteStore.addDevice(device), (deviceId) =>
      deviceId === undefined ? undefined : { deviceId, environmentId: self.id, name: self.name },
    )

  const accept = Effect.fnUntraced(function* (publicKey: string, input: typeof RedeemInput.Type) {
    if (!("environmentId" in input)) {
      const invite = yield* invited("device", input.secret)

      if (invite === undefined) return undefined
      const added = yield* admitDevice({ publicKey, name: input.name })

      if (added === undefined) return undefined
      invites.delete(invite)

      return added
    }

    const invite = yield* invited("environment", input.secret)

    if (invite === undefined) return undefined

    if (input.generation !== GENERATION) return { type: "mismatch" as const, version, generation: GENERATION }

    if (!(yield* remoteStore.addGuest({ environmentId: input.environmentId, publicKey, name: input.name })))
      return {
        type: "refused" as const,
        message:
          "it knows this environment by another key, or this key by another environment or device; remove the old one there (vibest environment ls or vibest device ls, then vibest environment remove, vibest environment revoke or vibest device remove), then use the code again",
      }
    invites.delete(invite)

    return { type: "accepted" as const }
  }, lock.withPermit)

  const redeem = (connection: Iroh.Connection) =>
    Effect.gen(function* () {
      const answered = yield* Effect.gen(function* () {
        const socket = yield* connection.socket
        const reader = yield* socket.reader
        const writer = yield* socket.writer
        const input = yield* Effect.flatMap(Iroh.readLine(reader), Schema.decodeUnknownEffect(RedeemInput))
        const answer = yield* accept(connection.publicKey, input)

        if (answer === undefined) return false
        yield* writer.write(`${yield* Schema.encodeEffect(Redeemed)(answer)}\n`)

        return true
      }).pipe(Effect.timeout(HANDSHAKE_WAIT))

      yield* answered
        ? connection.closed.pipe(Effect.timeout(HANDSHAKE_WAIT))
        : connection.refuse("the code is not valid")
    })

  const serve = (handshake: Iroh.Handshake) =>
    handshake.pipe(
      Effect.timeout(HANDSHAKE_WAIT),
      Effect.flatMap((connection) => (connection.protocol === "redeem" ? redeem(connection) : pipe(connection))),
      Effect.scoped,
      Effect.ignore,
      Effect.catchDefect((defect) => Effect.logError("serving a connection failed", defect)),
    )

  const listen = Effect.gen(function* () {
    if (accepting) return
    const endpoint = yield* iroh.endpoint.pipe(Scope.provide(scope))
    yield* endpoint.incoming.pipe(
      Stream.mapEffect(serve, { concurrency: "unbounded" }),
      Stream.runDrain,
      Effect.forkIn(scope),
    )
    accepting = true
  }).pipe(lock.withPermit)

  yield* Effect.gen(function* () {
    if ((yield* devices).length > 0) yield* listen
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning(`environments and devices added by code cannot connect: ${error.message}`),
    ),
    Effect.forkScoped,
  )

  const changePush = (deviceId: Environment.Id, push: Device.PushInput | null) =>
    Effect.gen(function* () {
      yield* phones

      const device =
        push === null ? yield* remoteStore.removeDevicePush(deviceId) : yield* remoteStore.setDevicePush(deviceId, push)

      if (device === undefined)
        return yield* DeviceNotFound.of(
          deviceId,
          (yield* devices).map((row) => row.deviceId),
        )

      return { deviceId, name: device.name }
    })

  return {
    listen: Effect.fn("Guests.listen")(({ port, token }: { readonly port: number; readonly token: string }) =>
      Deferred.succeed(
        listener,
        HttpClient.mapRequest(connect({ host: "127.0.0.1", port }), HttpClientRequest.bearerToken(token)),
      ),
    ),

    list,

    devices,

    phones,

    invite: Effect.fn("Guests.invite")(function* () {
      const now = yield* Clock.currentTimeMillis
      const expiresAt = now + Duration.toMillis(INVITE_TTL)
      const secret = Hex.encode(yield* random.randomBytes(SECRET_BYTES))
      const device = Hex.encode(yield* random.randomBytes(DEVICE_SECRET_BYTES))

      return yield* Effect.gen(function* () {
        yield* listen
        const { publicKey, relay: home } = yield* iroh.endpoint

        const relay = yield* home.pipe(
          Effect.timeoutOrElse({
            duration: RELAY_WAIT,
            orElse: () => Effect.fail(new Iroh.IrohFailed({ message: "no relay server answered in 20 s" })),
          }),
        )

        for (const invite of invites) if (invite.expiresAt <= now) invites.delete(invite)
        invites.add({ environment: secret, device, expiresAt })

        return {
          code: InviteCode.encode({ publicKey, environmentId: self.id, secret, relay }),
          name: commandName(self.name),
          expiresAt,
          url: DeviceLink.encode({ publicKey, secret: device, relays: [relay, ...(yield* iroh.relays)] }),
        }
      }).pipe(
        Effect.scoped,
        Effect.mapError((error) => new EnvironmentInviteFailed({ message: error.message })),
      )
    }),

    revoke: Effect.fn("Guests.revoke")(function* (environmentId: Environment.Id) {
      const guest = yield* removing(remoteStore.removeGuest(environmentId))

      if (guest === undefined)
        return yield* GuestNotFound.of(
          environmentId,
          (yield* list).map((row) => row.environmentId),
        )

      return { environmentId, name: guest.name }
    }),

    add: Effect.fn("Guests.add")(function* (device: Device.AddInput) {
      yield* listen.pipe(
        Effect.mapError(
          (error) =>
            new EnvironmentInviteFailed({
              message: error.message,
              action:
                "Check this machine's network and relay configuration, then try adding the device again; nothing was added.",
              actionBy: "user",
            }),
        ),
      )

      const added = yield* admitDevice(device)

      if (added === undefined)
        return yield* new Forbidden({
          method: "device.add",
          message: "this public key already belongs to a linked environment",
          action:
            "Remove or revoke the environment (`vibest environment remove` or `vibest environment revoke`) before adding that key as a device; nothing was added.",
          actionBy: "user",
        })

      return added
    }),

    remove: Effect.fn("Guests.remove")(function* (deviceId: Environment.Id) {
      const device =
        (yield* removing(remoteStore.removeDevice(deviceId))) ?? (yield* removing(remoteStore.removeGuest(deviceId)))

      if (device === undefined)
        return yield* DeviceNotFound.of(
          deviceId,
          (yield* devices).map((row) => row.deviceId),
        )

      return { deviceId, name: device.name }
    }),

    setPush: Effect.fn("Guests.setPush")((deviceId: Environment.Id, push: Device.PushInput) =>
      changePush(deviceId, push),
    ),

    removePush: Effect.fn("Guests.removePush")((deviceId: Environment.Id) => changePush(deviceId, null)),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/server/Guests") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [
    Iroh.node,
    RemoteStore.node,
    Identity.node,
    App.node,
    VibestApiTools.httpConnectorNode,
    PlatformNode.layout,
    PlatformNode.secureRandom,
  ],
})
