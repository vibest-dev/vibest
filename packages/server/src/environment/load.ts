import { SessionStore } from "@vibest/core/session/store"
import type { EnvironmentLoad } from "@vibest/schema/environment"
import { LayerNode } from "@vibest/util/layer-node"
import { Cache, Clock, Context, Duration, Effect, Layer } from "effect"

export * as Load from "./load.ts"

const READING_TTL = Duration.seconds(5)

export type HostReading = Pick<EnvironmentLoad, "cpu" | "memory">

export class HostSample extends Context.Service<HostSample, { readonly read: Effect.Effect<HostReading> }>()(
  "@vibest/server/HostSample",
) {}

export const hostSampleNode = LayerNode.unbound(HostSample)

const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const host = yield* HostSample

  const sample = Effect.fn("Load.sample")(function* (): Effect.fn.Return<EnvironmentLoad> {
    const reading = yield* host.read

    return {
      sampledAt: yield* Clock.currentTimeMillis,
      ...reading,
      executions: { working: yield* sessionStore.workingExecutions() },
    }
  })

  const cached = yield* Cache.make({
    capacity: 1,
    timeToLive: READING_TTL,
    lookup: (_key: "load") => sample(),
  })

  return {
    read: Effect.fn("Load.read")(() => Cache.get(cached, "load")),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/server/Load") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, hostSampleNode],
})
