import { Session } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, FiberMap, Layer, Predicate, type Schema } from "effect"

import * as Reactor from "../reactor.ts"
import { Delivery } from "./delivery.ts"
import { SessionRequests } from "./requests.ts"
import { STARTUP_DIALOG_POLL } from "./typed.ts"

export * as PlanReview from "./plan-review.ts"

const CALL = "plan-review"

export const QUESTION = "The plan waits for you. Write your answer here, or review it in the terminal."

const PAINT_TRIES = 5

const written = (reply: Schema.Json | undefined) => !Predicate.isString(reply) || reply.trim() !== ""

export const make = Effect.gen(function* () {
  const requests = yield* SessionRequests.Service
  const delivery = yield* Delivery.Service
  const watched = yield* FiberMap.make<Session.Id>()

  const ask = (id: Session.Id) =>
    requests
      .report(id, {
        call: CALL,
        asks: {
          asked: {
            type: "question",
            questions: [{ question: QUESTION, header: "Plan", options: [], multiple: false }],
          },
          answer: (answer) => (answer.type === "choices" ? answer.choices.flat().join("\n") : ""),
        },
      })
      .pipe(Effect.repeat({ until: written }))

  const watch = Effect.fn("PlanReview.watch")((id: Session.Id, shown: Effect.Effect<boolean> | undefined) =>
    shown === undefined
      ? FiberMap.remove(watched, id)
      : FiberMap.run(
          watched,
          id,
          shown.pipe(
            Effect.repeat({ until: (shows) => shows, schedule: STARTUP_DIALOG_POLL, times: PAINT_TRIES }),
            Effect.flatMap((shows) =>
              shows
                ? delivery.wake(id).pipe(
                    Effect.andThen(ask(id)),
                    Effect.flatMap((reply) => (Predicate.isString(reply) ? delivery.send(id, reply) : Effect.void)),
                  )
                : Effect.void,
            ),
            Reactor.logFailure(`answer the plan of ${id}`),
          ),
          { onlyIfMissing: true },
        ).pipe(Effect.asVoid),
  )

  return { watch }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/PlanReview") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Delivery.node, SessionRequests.node],
})
