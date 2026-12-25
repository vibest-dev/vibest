import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Effect, Layer } from "effect"

import { Database } from "../database/database.ts"
import { completeStep, newestStatus, openStep } from "./sql.ts"

export * as WorkflowStore from "./store.ts"

export const make = Effect.gen(function* () {
  const { sql } = yield* Database.Service

  return {
    openStep: Effect.fn("WorkflowStore.openStep")((sessionId: string) => openStep(sql, sessionId).pipe(Effect.orDie)),

    complete: Effect.fn("WorkflowStore.complete")(function* (id: string, output: string) {
      yield* completeStep(sql, id, output, yield* Clock.currentTimeMillis).pipe(Effect.orDie)
    }),

    newestStatus: Effect.fn("WorkflowStore.newestStatus")((sessionId: string) =>
      newestStatus(sql, sessionId).pipe(Effect.orDie),
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/WorkflowStore") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({ service: Service, layer, deps: [Database.node] })
