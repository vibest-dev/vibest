import { DeviceStore } from "@vibest/core/device/store"
import { PlatformNode } from "@vibest/core/effect/platform"
import { identifierSequence } from "@vibest/core/identifier"
import { Identity } from "@vibest/core/identity"
import { Host } from "@vibest/plugin/host"
import { Device, DeviceNotFound, InvalidDeviceCode, TailscalePortTaken } from "@vibest/schema/device"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Duration, Effect, Layer, Semaphore } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { Hex } from "effect/encoding"

import { Tailscale } from "./tailscale.ts"

export * as Devices from "./devices.ts"

export const LINK = Duration.minutes(5)
export const IDLE = Duration.days(30)
const RENEW = Duration.days(1)
export const GRACE = Duration.minutes(1)
const STOP = Duration.seconds(5)
const RETRY = Host.reconnectSchedule({ first: Duration.seconds(1), max: Duration.minutes(1) })

const textEncoder = new TextEncoder()

const make = Effect.gen(function* () {
  const store = yield* DeviceStore.Service
  const tailscale = yield* Tailscale.Service
  const self = yield* Identity.Service
  const random = yield* SecureRandom.SecureRandom
  const digest = yield* Digest.Digest
  const nextId = yield* identifierSequence("descending")
  const scope = yield* Effect.scope
  const lock = yield* Semaphore.make(1)
  const local = yield* Deferred.make<string>()
  const codes = new Map<string, number>()
  const signedOut = new Map<string, Deferred.Deferred<void>>()
  let tailnet: string | undefined

  const gone = (deviceId: string) => {
    const known = signedOut.get(deviceId) ?? Deferred.makeUnsafe<void>()
    signedOut.set(deviceId, known)

    return known
  }

  const secret = (bytes: number) => Effect.map(random.randomBytes(bytes), Hex.encode)
  const hash = (text: string) => digest.digestHex(Digest.sha256, textEncoder.encode(text)).pipe(Effect.orDie)
  const forget = Effect.flatMap(Clock.currentTimeMillis, (now) => store.removeUnused(now - Duration.toMillis(IDLE)))
  const list = Effect.andThen(forget, store.list)
  const lastPort = Effect.map(store.setting("tailscale_https_port"), (port) => Number(port ?? 443))

  const takeDown = Effect.gen(function* () {
    const target = yield* store.setting("tailscale_target")

    if (target === undefined) return
    const httpsPort = yield* lastPort

    if ((yield* tailscale.served(httpsPort)) === target) yield* tailscale.off(httpsPort)
    yield* store.unset("tailscale_target")
    tailnet = undefined
  })

  const putUp = Effect.fnUntraced(function* (httpsPort: number) {
    const name = yield* tailscale.name
    const target = yield* Deferred.await(local)
    const served = yield* tailscale.served(httpsPort)
    const samePort = httpsPort === (yield* lastPort)
    const own = samePort ? yield* store.setting("tailscale_target") : undefined

    if (served !== undefined && served !== target && served !== own) return yield* new TailscalePortTaken({ httpsPort })

    if (!samePort || served !== target) yield* takeDown
    yield* store.set("tailscale_https_port", String(httpsPort))
    yield* store.set("tailscale_target", target)

    if (served !== target) yield* tailscale.serve(httpsPort, target)
    tailnet = httpsPort === 443 ? name : `${name}:${httpsPort}`

    return tailnet
  })

  const unused = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis

    for (const [code, expiresAt] of codes) if (expiresAt <= now) codes.delete(code)

    return codes.size === 0 && (yield* list).length === 0
  })

  const takeDownUnused = Effect.gen(function* () {
    if (yield* unused) yield* takeDown
  }).pipe(
    lock.withPermit,
    Effect.catch((error) => Effect.logWarning(`the Tailscale address stays on: ${error.message}`)),
  )

  const start = Effect.gen(function* () {
    if (yield* unused) yield* takeDown
    else yield* putUp(yield* lastPort)
  }).pipe(lock.withPermit)

  yield* Effect.addFinalizer(() =>
    takeDown.pipe(
      Effect.timeout(STOP),
      Effect.interruptible,
      Effect.catch((error) => Effect.logWarning(`the Tailscale address stays on: ${error.message}`)),
    ),
  )

  return {
    listen: Effect.fn("Devices.listen")(function* (url: string) {
      yield* Deferred.succeed(local, url)
      yield* start.pipe(
        Effect.tapError((error) => Effect.logWarning(`phones cannot reach this computer: ${error.message}`)),
        Effect.catchTag("TailscaleUnavailable", () => Effect.retry(start, RETRY)),
        Effect.ignore,
        Effect.forkIn(scope),
      )
    }),

    tailnet: () => tailnet,

    add: Effect.fn("Devices.add")(function* (httpsPort: number | undefined) {
      const host = yield* putUp(httpsPort ?? (yield* lastPort))
      const code = yield* secret(16)
      const expiresAt = (yield* Clock.currentTimeMillis) + Duration.toMillis(LINK)
      codes.set(yield* hash(code), expiresAt)
      yield* takeDownUnused.pipe(Effect.delay(LINK), Effect.forkIn(scope))

      return { url: `https://${host}/auth/enter?code=${code}`, expiresAt }
    }, lock.withPermit),

    signIn: Effect.fn("Devices.signIn")(function* (code: string, name: string) {
      const key = yield* hash(code)
      const expiresAt = codes.get(key) ?? 0
      codes.delete(key)
      const now = yield* Clock.currentTimeMillis

      if (expiresAt <= now) return yield* new InvalidDeviceCode({})
      const token = yield* secret(32)
      const deviceId = Device.ID.make(`dev_${yield* nextId(now)}`)
      yield* store.insert({ deviceId, name, tokenHash: yield* hash(token) })

      return { deviceId, token, environmentId: self.id, name: self.name }
    }, lock.withPermit),

    admit: Effect.fnUntraced(function* (token: string) {
      const device = yield* store.byTokenHash(yield* hash(token))

      if (device === undefined) return undefined
      const idle = (yield* Clock.currentTimeMillis) - device.usedAt

      if (idle >= Duration.toMillis(IDLE)) return undefined

      if (idle >= Duration.toMillis(RENEW)) yield* store.used(device.deviceId)

      return device.deviceId
    }),

    signedOut: (deviceId: Device.ID) => Effect.suspend(() => Deferred.await(gone(deviceId))),

    list,

    remove: Effect.fn("Devices.remove")(function* (deviceId: string) {
      if (!(yield* store.remove(deviceId))) return yield* new DeviceNotFound({ deviceId })
      yield* Deferred.succeed(gone(deviceId), undefined)
      yield* takeDownUnused.pipe(Effect.delay(GRACE), Effect.forkIn(scope))
    }),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/server/Devices") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [DeviceStore.node, Tailscale.node, Identity.node, PlatformNode.secureRandom, PlatformNode.digest],
})
