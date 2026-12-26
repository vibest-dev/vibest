import { HttpConnector } from "@vibest/client/client"
import { DeviceStore } from "@vibest/core/device/store"
import { PlatformNode } from "@vibest/core/effect/platform"
import { identifierSequence } from "@vibest/core/identifier"
import { Identity } from "@vibest/core/identity"
import { Device, DeviceLinkFailed, DeviceNotFound } from "@vibest/schema/device"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Duration, Effect, Layer, Schema, Semaphore } from "effect"
import { SecureRandom } from "effect/crypto"
import { Hex } from "effect/encoding"
import { HttpClient, HttpClientRequest } from "effect/http"

import { VibestApiTools } from "./codemode/vibest-api-tools.ts"
import { Iroh } from "./environment/iroh.ts"
import { admittedPhone, servePipe } from "./environment/serve-pipe.ts"
import { sameToken } from "./web-login.ts"

export * as Devices from "./devices.ts"

export const LINK = Duration.minutes(5)
export const IDLE = Duration.days(30)
const RENEW = Duration.days(1)

const readSignIn = Schema.decodeUnknownEffect(Schema.fromJsonString(Device.SignInInput))
const writeSignedIn = Schema.encodeEffect(Schema.fromJsonString(Device.SignedIn))

const make = Effect.gen(function* () {
  const store = yield* DeviceStore.Service
  const iroh = yield* Iroh.Service
  const self = yield* Identity.Service
  const random = yield* SecureRandom.SecureRandom
  const connect = yield* HttpConnector.Service
  const nextId = yield* identifierSequence("descending")
  const scope = yield* Effect.scope
  const lock = yield* Semaphore.make(1)
  const local = yield* Deferred.make<HttpClient.HttpClient>()
  const codes = new Map<string, number>()
  const live = new Map<string, Set<Iroh.Connection>>()

  const forget = Effect.flatMap(Clock.currentTimeMillis, (now) => store.removeUnused(now - Duration.toMillis(IDLE)))
  const list = Effect.andThen(forget, store.list)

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
      yield* forget
      const device = yield* store.byPublicKey(publicKey)

      if (device === undefined) return yield* connection.refuse("signed out")

      if ((yield* Clock.currentTimeMillis) - device.usedAt >= Duration.toMillis(RENEW))
        yield* store.used(device.deviceId)
      const socket = yield* connection.socket.pipe(Effect.timeout(Iroh.HANDSHAKE_WAIT))
      yield* servePipe(socket, admittedPhone, yield* Deferred.await(local)).pipe(Effect.raceFirst(connection.closed))
    })

  const enter = Effect.fnUntraced(function* (publicKey: string, { code, name }: Device.SignInInput) {
    const now = yield* Clock.currentTimeMillis
    const known = [...codes.keys()].find((each) => sameToken(each, code))

    if (known === undefined || codes.get(known)! <= now) return undefined
    codes.delete(known)

    return yield* store.signIn({ deviceId: Device.ID.make(`dev_${yield* nextId(now)}`), name, publicKey })
  }, lock.withPermit)

  const signIn = (connection: Iroh.Connection) =>
    Effect.gen(function* () {
      const socket = yield* connection.socket
      const reader = yield* socket.reader
      const writer = yield* socket.writer
      const deviceId = yield* enter(connection.publicKey, yield* Effect.flatMap(Iroh.readLine(reader), readSignIn))

      if (deviceId === undefined) return yield* connection.refuse("the code is not valid")
      yield* writer.write(`${yield* writeSignedIn({ deviceId, environmentId: self.id, name: self.name })}\n`)
      yield* connection.closed
    }).pipe(Effect.timeout(Iroh.HANDSHAKE_WAIT))

  const sync = yield* iroh.door({
    protocols: ["phone", "phoneSignIn"],
    needed: Effect.map(list, (devices) => codes.size > 0 || devices.length > 0),
    serve: (connection) => (connection.protocol === "phoneSignIn" ? signIn(connection) : pipe(connection)),
  })

  const drop = (code: string) => Effect.sync(() => codes.delete(code)).pipe(Effect.andThen(sync), Effect.ignore)

  return {
    listen: Effect.fn("Devices.listen")(function* (listener: { readonly port: number; readonly token: string }) {
      yield* Deferred.succeed(
        local,
        HttpClient.mapRequest(connect({ host: "127.0.0.1", port: listener.port }), (request) =>
          HttpClientRequest.bearerToken(request, listener.token),
        ),
      )
      yield* sync.pipe(
        Effect.catch((error) => Effect.logWarning(`phones cannot reach this computer: ${error.message}`)),
        Effect.forkIn(scope),
      )
    }),

    add: Effect.fn("Devices.add")(function* () {
      const code = Hex.encode(yield* random.randomBytes(16))
      const expiresAt = (yield* Clock.currentTimeMillis) + Duration.toMillis(LINK)
      codes.set(code, expiresAt)

      return yield* Effect.gen(function* () {
        yield* sync
        const endpoint = yield* iroh.endpoint
        const relay = yield* Iroh.home(endpoint)
        yield* drop(code).pipe(Effect.delay(LINK), Effect.forkIn(scope))

        return {
          url: Device.linkOf({ publicKey: endpoint.publicKey, code, relays: [relay, ...(yield* iroh.relays)] }),
          expiresAt,
        }
      }).pipe(
        Effect.scoped,
        Effect.onError(() => drop(code)),
        Effect.mapError((error) => new DeviceLinkFailed({ message: error.message })),
      )
    }),

    list,

    remove: Effect.fn("Devices.remove")(function* (deviceId: string) {
      const publicKey = yield* store.remove(deviceId)

      if (publicKey === undefined) return yield* new DeviceNotFound({ deviceId })
      yield* Effect.forEach([...(live.get(publicKey) ?? [])], (connection) => connection.refuse("signed out"), {
        discard: true,
      })
      yield* sync.pipe(Effect.ignore)
    }),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/server/Devices") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [DeviceStore.node, Iroh.node, Identity.node, VibestApiTools.httpConnectorNode, PlatformNode.secureRandom],
})
