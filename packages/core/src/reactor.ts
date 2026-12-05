import { LayerNode } from "@vibest/util/layer-node"
import { Cause, type Duration, Effect, FiberMap, FiberSet, Layer, Stream } from "effect"

import * as AttentionProjector from "./attention/projector.ts"
import { Bus, type BusEvent } from "./bus.ts"
import { PlatformNode } from "./effect/platform.ts"
import * as IssueProjector from "./issue/projector.ts"
import * as ProjectProjector from "./project/projector.ts"
import * as RemoteProjector from "./remote/projector.ts"
import * as SessionProjector from "./session/projector.ts"

const projectors = Layer.mergeAll(
  ProjectProjector.layer,
  SessionProjector.layer,
  RemoteProjector.layer,
  IssueProjector.layer,
  AttentionProjector.layer,
)

export const Projectors = {
  layer: projectors,
  node: LayerNode.make({ name: "vibest/Projectors", layer: projectors, deps: [Bus.node, PlatformNode.sqlClient] }),
  replay: projectors.pipe(Layer.provideMerge(Bus.layer)),
} as const

type EventOf<T extends BusEvent["type"]> = Extract<BusEvent, { readonly type: T }>

export const logFailure =
  (what: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.logWarning(what, cause))),
    )

export const make = Effect.gen(function* () {
  const bus = yield* Bus.Service
  const handlers = yield* FiberSet.make()
  const timers = yield* FiberMap.make<string>()

  return {
    on: <T extends BusEvent["type"]>(
      definitions: ReadonlyArray<{ readonly type: T }>,
      handle: (event: EventOf<T>) => Effect.Effect<unknown, unknown>,
    ) =>
      Effect.gen(function* () {
        const subscription = yield* bus.subscribe(definitions)
        yield* Stream.fromSubscription(subscription).pipe(
          Stream.runForEach((event) =>
            FiberSet.run(handlers, logFailure(`handle ${event.type}`)(Effect.suspend(() => handle(event)))),
          ),
          Effect.forkScoped,
        )
      }),
    arm: (key: string, delay: Duration.Duration, effect: Effect.Effect<unknown, unknown>) =>
      FiberMap.run(
        timers,
        key,
        Effect.sleep(delay).pipe(Effect.andThen(FiberSet.run(handlers, logFailure(key)(effect)))),
      ).pipe(Effect.asVoid),
    cancel: (key: string) => FiberMap.remove(timers, key),
  }
})
