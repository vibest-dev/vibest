import { LayerNode } from "@vibest/util/layer-node"
import { Context, type Duration, Effect, FiberMap, FiberSet, Layer } from "effect"

import { logFailure } from "../reactor.ts"

export * as AutomationScheduler from "./scheduler.ts"

export interface Interface {
  readonly arm: (key: string, delay: Duration.Duration, effect: Effect.Effect<unknown, unknown>) => Effect.Effect<void>
  readonly cancel: (key: string) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/AutomationScheduler") {}

export const make = Effect.gen(function* () {
  const timers = yield* FiberMap.make<string>()
  const handlers = yield* FiberSet.make()

  return Service.of({
    arm: (key, delay, effect) =>
      FiberMap.run(
        timers,
        key,
        Effect.sleep(delay).pipe(Effect.andThen(FiberSet.run(handlers, logFailure(key)(effect)))),
      ).pipe(Effect.asVoid),
    cancel: (key) => FiberMap.remove(timers, key),
  })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [] })
