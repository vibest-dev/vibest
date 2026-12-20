import { LayerNode } from "@vibest/util/layer-node"
import { Effect, Layer } from "effect"

import { Harness } from "../harness.ts"
import { Plugins } from "../plugin.ts"
import { Harnesses } from "./registry.ts"

export * as HarnessWarmUp from "./warm-up.ts"

export const node = LayerNode.make({
  name: "@vibest/HarnessWarmUp",
  layer: Layer.effectDiscard(
    Effect.gen(function* () {
      const plugins = yield* Plugins.Service

      const warmUp = Harness.warmUp.pipe(
        Effect.provideService(Harness.Service, yield* Harness.Service),
        Effect.provideService(Harnesses.Service, yield* Harnesses.Service),
      )

      yield* Effect.forkIn(Effect.andThen(plugins.settled, warmUp), yield* Effect.scope)
    }),
  ),
  deps: [Harness.node, Harnesses.node, Plugins.node],
})
