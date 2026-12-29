import { PlatformNode } from "@vibest/core/effect/platform"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Effect, Layer, Option } from "effect"
import { SecureRandom } from "effect/crypto"
import { Hex } from "effect/encoding"
import { UrlParams } from "effect/http"

export * as WebLogin from "./web-login.ts"

export const TICKET_MS = 60_000

export interface Interface {
  readonly listen: (origin: string) => Effect.Effect<void>
  readonly open: (next: string) => Effect.Effect<string>
  readonly enter: (ticket: string) => Effect.Effect<Option.Option<string>>
  readonly admits: (cookie: string | undefined) => boolean
}

export class Service extends Context.Service<Service, Interface>()("@vibest/server/WebLogin") {}

export const FromDevice = Context.Reference<boolean>("@vibest/server/FromDevice", { defaultValue: () => false })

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

export const make = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom
  const token = Effect.map(random.randomBytes(32), Hex.encode)
  const cookie = yield* token
  const origin = yield* Deferred.make<string>()
  const tickets = new Map<string, number>()

  return Service.of({
    listen: (url) => Effect.asVoid(Deferred.succeed(origin, url)),
    open: Effect.fn("WebLogin.open")(function* (next: string) {
      const now = yield* Clock.currentTimeMillis

      for (const [ticket, expires] of tickets) if (expires <= now) tickets.delete(ticket)
      const ticket = yield* token
      tickets.set(ticket, now + TICKET_MS)

      return `${yield* Deferred.await(origin)}/auth/enter?${UrlParams.toString(UrlParams.fromInput({ ticket, next }))}`
    }),
    enter: Effect.fn("WebLogin.enter")(function* (ticket: string) {
      const expires = tickets.get(ticket)
      tickets.delete(ticket)
      const now = yield* Clock.currentTimeMillis

      return expires !== undefined && now < expires ? Option.some(cookie) : Option.none()
    }),
    admits: (candidate) => sameToken(cookie, candidate),
  })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [PlatformNode.secureRandom] })
