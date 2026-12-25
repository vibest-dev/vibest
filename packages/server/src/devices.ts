import { DeviceStore } from "@vibest/core/device/store"
import { PlatformNode } from "@vibest/core/effect/platform"
import { identifierSequence } from "@vibest/core/identifier"
import { Identity } from "@vibest/core/identity"
import { Device, DeviceNotFound, InvalidDeviceCode, TailscalePortTaken } from "@vibest/schema/device"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Duration, Effect, Layer, type Scope } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { Hex } from "effect/encoding"
import { UrlParams } from "effect/http"

import { Tailscale } from "./tailscale.ts"

export * as Devices from "./devices.ts"

export const LOCAL_LINK = Duration.seconds(60)
export const TAILSCALE_LINK = Duration.minutes(5)
export const IDLE = Duration.days(30)
const RENEW = Duration.days(1)

const textEncoder = new TextEncoder()

export const sameToken = (expected: string, candidate: string | undefined): boolean => {
  if (candidate === undefined) return false
  const want = textEncoder.encode(expected)
  const got = textEncoder.encode(candidate)

  if (got.length !== want.length) return false
  let diff = 0

  for (let i = 0; i < want.length; i++) {
    diff |= (want[i] ?? 0) ^ (got[i] ?? 0)
  }

  return diff === 0
}

export const CurrentDoor = Context.Reference<Device.Via | undefined>("@vibest/server/Devices/CurrentDoor", {
  defaultValue: () => undefined,
})

export interface Admitted {
  readonly deviceId: Device.ID
  readonly renewed: boolean
}

export const httpsPortOf = (host: string) => Number(host.split(":")[1] ?? 443)

const make = Effect.gen(function* () {
  const store = yield* DeviceStore.Service
  const tailscale = yield* Tailscale.Service
  const self = yield* Identity.Service
  const random = yield* SecureRandom.SecureRandom
  const digest = yield* Digest.Digest
  const nextId = yield* identifierSequence("descending")
  const local = yield* Deferred.make<number>()
  const codes = new Map<string, { readonly via: Device.Via; readonly expiresAt: number }>()
  const signedOut = new Map<string, Deferred.Deferred<void>>()
  let tailnet = yield* store.setting("tailscale_host")

  const secret = (bytes: number) => Effect.map(random.randomBytes(bytes), Hex.encode)
  const hash = (text: string) => digest.digestHex(Digest.sha256, textEncoder.encode(text)).pipe(Effect.orDie)

  const link = Effect.fnUntraced(function* (origin: string, via: Device.Via, next: string) {
    const now = yield* Clock.currentTimeMillis

    for (const [key, code] of codes) if (code.expiresAt <= now) codes.delete(key)
    const code = yield* secret(16)
    const expiresAt = now + Duration.toMillis(via === "local" ? LOCAL_LINK : TAILSCALE_LINK)
    codes.set(yield* hash(code), { via, expiresAt })

    return {
      url: `${origin}/auth/enter?${UrlParams.toString(UrlParams.fromInput({ code, ...(next !== "/" && { next }) }))}`,
      expiresAt,
    }
  })

  const spend = Effect.fnUntraced(function* (code: string, via: Device.Via | undefined) {
    const key = yield* hash(code)
    const found = codes.get(key)

    if (found === undefined || found.via !== via) return undefined
    codes.delete(key)

    return found.expiresAt > (yield* Clock.currentTimeMillis) ? found.via : undefined
  })

  const redeem = Effect.fnUntraced(function* (code: string, name: string, door: Device.Via | undefined) {
    const via = yield* spend(code, door)

    if (via === undefined) return undefined
    const token = yield* secret(32)
    const deviceId = Device.ID.make(`dev_${yield* nextId(yield* Clock.currentTimeMillis)}`)
    yield* store.insert({ deviceId, name, via, tokenHash: yield* hash(token) })

    return { deviceId, token }
  })

  const forget = Effect.flatMap(Clock.currentTimeMillis, (now) => store.removeUnused(now - Duration.toMillis(IDLE)))

  const point = Effect.fnUntraced(function* (host: string, port: number) {
    const httpsPort = httpsPortOf(host)
    const target = `http://127.0.0.1:${port}`
    const served = yield* tailscale.served(httpsPort)
    const before = yield* store.setting("tailscale_port")

    if (served !== undefined && served !== target && served !== `http://127.0.0.1:${before}`)
      return yield* new TailscalePortTaken({ httpsPort })

    if (served !== target) yield* tailscale.serve(httpsPort, target)
    yield* store.set("tailscale_port", String(port))
  })

  const pointAgain = Effect.fnUntraced(function* (host: string, port: number) {
    if ((yield* store.setting("tailscale_port")) === String(port)) return
    const served = yield* tailscale.served(httpsPortOf(host))

    if (served !== undefined) yield* point(host, port)
  })

  yield* forget

  return {
    port: Effect.map(store.setting("web_port"), (port) => Number(port ?? 0)),

    listen: Effect.fn("Devices.listen")(function* (port: number): Effect.fn.Return<void, never, Scope.Scope> {
      yield* store.set("web_port", String(port))
      yield* Deferred.succeed(local, port)

      if (tailnet !== undefined)
        yield* pointAgain(tailnet, port).pipe(
          Effect.catch((error) => Effect.logWarning(`the Tailscale address does not lead here: ${error.message}`)),
          Effect.forkScoped,
        )
    }),

    tailnet: () => tailnet,

    openLocal: Effect.fn("Devices.openLocal")(function* (next: string) {
      return (yield* link(`http://127.0.0.1:${yield* Deferred.await(local)}`, "local", next)).url
    }),

    add: Effect.fn("Devices.add")(function* (httpsPort: number | undefined) {
      const name = yield* tailscale.name
      const port = httpsPort ?? (tailnet === undefined ? 443 : httpsPortOf(tailnet))
      const host = port === 443 ? name : `${name}:${port}`
      yield* point(host, yield* Deferred.await(local))
      yield* store.set("tailscale_host", host)
      tailnet = host

      return yield* link(`https://${host}`, "tailscale", "/")
    }),

    spend: Effect.fn("Devices.spend")(function* (code: string, via: Device.Via) {
      yield* spend(code, via)
    }),

    enter: Effect.fn("Devices.enter")(function* (code: string, name: string, via: Device.Via | undefined) {
      return (yield* redeem(code, name, via))?.token
    }),

    signIn: Effect.fn("Devices.signIn")(function* (code: string, name: string) {
      const device = yield* redeem(code, name, yield* CurrentDoor)

      if (device === undefined) return yield* new InvalidDeviceCode({})

      return { ...device, environmentId: self.id, name: self.name }
    }),

    admit: Effect.fnUntraced(function* (token: string, via: Device.Via) {
      const device = yield* store.byTokenHash(yield* hash(token))
      const idle = device === undefined ? 0 : (yield* Clock.currentTimeMillis) - device.usedAt

      if (device?.via !== via || idle >= Duration.toMillis(IDLE)) return undefined
      const renewed = idle >= Duration.toMillis(RENEW)

      if (renewed) yield* store.used(device.deviceId)

      return { deviceId: device.deviceId, renewed } satisfies Admitted
    }),

    signedOut: (deviceId: Device.ID) =>
      Effect.suspend(() => {
        const known = signedOut.get(deviceId) ?? Deferred.makeUnsafe<void>()
        signedOut.set(deviceId, known)

        return Deferred.await(known)
      }),

    list: Effect.andThen(forget, store.list),

    remove: Effect.fn("Devices.remove")(function* (deviceId: string) {
      if (!(yield* store.remove(deviceId))) return yield* new DeviceNotFound({ deviceId })
      const known = signedOut.get(deviceId)
      signedOut.delete(deviceId)

      if (known !== undefined) yield* Deferred.succeed(known, undefined)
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
