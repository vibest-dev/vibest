import type { Harness } from "@vibest/plugin/builtin"
import { type Request, RequestNotOpen } from "@vibest/schema/request"
import { Session, type SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Effect, Layer, type Schema } from "effect"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { identifierSequence } from "../identifier.ts"
import { requireSession, SessionStore } from "./store.ts"

export * as SessionRequests from "./requests.ts"

type Asks = NonNullable<Harness.HarnessRequest["asks"]>

interface Open extends Request.Info {
  readonly sessionId: Session.Id
  readonly toolName: string
  readonly detail: string
  readonly answered: Deferred.Deferred<Schema.Json | undefined>
  readonly answer: Asks["answer"]
}

export interface Interface {
  readonly report: (id: Session.Id, request: Harness.HarnessRequest) => Effect.Effect<Schema.Json | undefined>
  readonly list: (id: Session.Id) => Effect.Effect<ReadonlyArray<Request.Info>, SessionNotFound>
  readonly answer: (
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

    const of = (sessionId: Session.Id) => [...open.values()].filter((request) => request.sessionId === sessionId)
    const changed = (sessionId: Session.Id) => bus.publish(Session.Event.RequestChanged, { sessionId })

    const settle = (sessionId: Session.Id, { toolName, detail }: Harness.HarnessRequest) => {
      const settled = of(sessionId).find((request) => request.toolName === toolName && request.detail === detail)

      return settled === undefined ? Effect.void : Deferred.succeed(settled.answered, undefined)
    }

    const ask = (sessionId: Session.Id, { toolName, detail }: Harness.HarnessRequest, { asked, answer }: Asks) =>
      Effect.acquireUseRelease(
        Effect.gen(function* () {
          const requestId = `req_${yield* nextId(yield* Clock.currentTimeMillis)}`
          const answered = yield* Deferred.make<Schema.Json | undefined>()
          open.set(requestId, { requestId, sessionId, toolName, detail, asked, answered, answer })
          yield* changed(sessionId)

          return { requestId, answered }
        }),
        ({ answered }) => Deferred.await(answered),
        ({ requestId }) =>
          Effect.andThen(
            Effect.sync(() => open.delete(requestId)),
            changed(sessionId),
          ),
      )

    return Service.of({
      report: Effect.fn("SessionRequests.report")((id, request) =>
        request.asks === undefined ? Effect.as(settle(id, request), undefined) : ask(id, request, request.asks),
      ),
      list: Effect.fn("SessionRequests.list")(function* (id) {
        yield* requireSession(sessionStore, id)

        return of(id).map(({ requestId, asked }) => ({ requestId, asked }))
      }),
      answer: Effect.fn("SessionRequests.answer")(function* (id, requestId, answer) {
        yield* requireSession(sessionStore, id)
        const request = open.get(requestId)

        const accepted =
          request?.sessionId === id &&
          offers(request.asked, answer) &&
          (yield* Deferred.succeed(request.answered, request.answer(answer)))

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
