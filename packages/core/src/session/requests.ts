import { type Request, RequestNotOpen } from "@vibest/schema/request"
import { Session, type SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Effect, Layer } from "effect"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { identifierSequence } from "../identifier.ts"
import { requireSession, SessionStore } from "./store.ts"

export * as SessionRequests from "./requests.ts"

interface Open {
  readonly sessionId: Session.Id
  readonly info: Request.Info
  readonly answered: Deferred.Deferred<Request.Answer>
}

export interface Interface {
  readonly ask: (id: Session.Id, request: Omit<Request.Info, "requestId">) => Effect.Effect<Request.Answer>
  readonly list: (id: Session.Id) => Effect.Effect<ReadonlyArray<Request.Info>, SessionNotFound>
  readonly reply: (
    id: Session.Id,
    requestId: string,
    answer: Request.Answer,
  ) => Effect.Effect<void, SessionNotFound | RequestNotOpen>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionRequests") {}

const offers = (asked: Request.Asked, answer: Request.Answer) => {
  if (asked.type === "question") return answer.type === "choices" && answer.choices.length === asked.questions.length

  return answer.type === "option" && asked.options.some((option) => option.optionId === answer.optionId)
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sessionStore = yield* SessionStore.Service
    const nextId = yield* identifierSequence("ascending")
    const open = new Map<string, Open>()

    const changed = (sessionId: Session.Id) => bus.publish(Session.Event.RequestChanged, { sessionId })

    return Service.of({
      ask: Effect.fn("SessionRequests.ask")((sessionId, request) =>
        Effect.acquireUseRelease(
          Effect.gen(function* () {
            const requestId = `req_${yield* nextId(yield* Clock.currentTimeMillis)}`
            const answered = yield* Deferred.make<Request.Answer>()
            open.set(requestId, { sessionId, info: { requestId, ...request }, answered })
            yield* changed(sessionId)

            return { requestId, answered }
          }),
          ({ answered }) => Deferred.await(answered),
          ({ requestId }) =>
            Effect.andThen(
              Effect.sync(() => open.delete(requestId)),
              changed(sessionId),
            ),
        ),
      ),
      list: Effect.fn("SessionRequests.list")(function* (id) {
        yield* requireSession(sessionStore, id)

        return [...open.values()].flatMap(({ sessionId, info }) => (sessionId === id ? [info] : []))
      }),
      reply: Effect.fn("SessionRequests.reply")(function* (id, requestId, answer) {
        yield* requireSession(sessionStore, id)
        const request = open.get(requestId)

        const accepted =
          request?.sessionId === id &&
          offers(request.info.asked, answer) &&
          (yield* Deferred.succeed(request.answered, answer))

        if (!accepted) return yield* new RequestNotOpen({ sessionId: id, requestId })
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionStore.node, PlatformNode.secureRandom],
})
