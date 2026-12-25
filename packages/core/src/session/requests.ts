import type { Harness } from "@vibest/plugin/builtin"
import { type Request, RequestNotOpen } from "@vibest/schema/request"
import { Session, type SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Effect, Layer, type Schema } from "effect"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { identifierSequence } from "../identifier.ts"
import { SessionLive } from "./live.ts"
import { requireSession, SessionStore } from "./store.ts"

export * as SessionRequests from "./requests.ts"

type Asks = NonNullable<Harness.HarnessRequest["asks"]>

interface Open {
  readonly sessionId: Session.Id
  readonly info: Request.Info
  readonly call: string
  readonly answered: Deferred.Deferred<Schema.Json | undefined>
  readonly answer: Asks["answer"]
}

export interface Interface {
  readonly report: (id: Session.Id, request: Harness.HarnessRequest) => Effect.Effect<Schema.Json | undefined>
  readonly list: (id: Session.Id) => Effect.Effect<ReadonlyArray<Request.Info>, SessionNotFound>
  readonly reply: (
    id: Session.Id,
    requestId: string,
    answer: Request.Answer,
  ) => Effect.Effect<void, SessionNotFound | RequestNotOpen>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionRequests") {}

const offers = (asked: Request.Asked, answer: Request.Answer) => {
  if (asked.type === "question")
    return (
      answer.type === "choices" &&
      answer.choices.length === asked.questions.length &&
      asked.questions.every(
        ({ ownWords, options }, n) =>
          ownWords !== false || answer.choices[n]!.every((choice) => options.some(({ label }) => label === choice)),
      )
    )

  return answer.type === "option" && asked.options.some((option) => option.optionId === answer.optionId)
}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sessionLive = yield* SessionLive.Service
    const sessionStore = yield* SessionStore.Service
    const nextId = yield* identifierSequence("ascending")
    const open = new Map<string, Open>()

    const changed = (sessionId: Session.Id) =>
      Effect.gen(function* () {
        const asking = [...open.values()].some((request) => request.sessionId === sessionId)
        yield* sessionLive.setAsking(sessionId, asking)
        yield* bus.publish(Session.Event.RequestChanged, { sessionId })
      })

    const settle = (sessionId: Session.Id, call: string) => {
      const settled = [...open.values()].find((request) => request.sessionId === sessionId && request.call === call)

      return settled === undefined ? Effect.void : Deferred.succeed(settled.answered, undefined)
    }

    const ask = (sessionId: Session.Id, call: string, { answer, ...request }: Asks) =>
      Effect.acquireUseRelease(
        Effect.gen(function* () {
          const requestId = `req_${yield* nextId(yield* Clock.currentTimeMillis)}`
          const answered = yield* Deferred.make<Schema.Json | undefined>()
          open.set(requestId, { sessionId, info: { requestId, ...request }, call, answered, answer })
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
      report: Effect.fn("SessionRequests.report")((id, { call, asks }) =>
        asks === undefined ? Effect.as(settle(id, call), undefined) : ask(id, call, asks),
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
          (yield* Deferred.succeed(request.answered, request.answer(answer)))

        if (!accepted) return yield* new RequestNotOpen({ sessionId: id, requestId })
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionLive.node, SessionStore.node, PlatformNode.secureRandom],
})
