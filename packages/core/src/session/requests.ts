import type { Harness } from "@vibest/plugin/builtin"
import { Form } from "@vibest/schema/form"
import { Permission } from "@vibest/schema/permission"
import type { Request } from "@vibest/schema/request"
import { Session, type SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Effect, Layer, type Schema } from "effect"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { identifierSequence } from "../identifier.ts"
import { decided, filled, formOf, permissionOf } from "./asked.ts"
import { SessionLive } from "./live.ts"
import { requireSession, SessionStore } from "./store.ts"

export * as SessionRequests from "./requests.ts"

type Asks = NonNullable<Harness.HarnessRequest["asks"]>

type Told =
  | { readonly type: "decision"; readonly reply: Permission.Decision }
  | { readonly type: "answer"; readonly answer: Form.Answer }
  | { readonly type: "cancelled" }

interface Open {
  readonly sessionId: Session.Id
  readonly info: Request.Info
  readonly call: string
  readonly answered: Deferred.Deferred<Schema.Json | undefined>
  readonly answer: Asks["answer"]
  told?: Told
}

export interface Interface {
  readonly report: (id: Session.Id, request: Harness.HarnessRequest) => Effect.Effect<Schema.Json | undefined>
  readonly list: (id: Session.Id) => Effect.Effect<ReadonlyArray<Request.Info>, SessionNotFound>
  readonly permissions: (id: Session.Id) => Effect.Effect<ReadonlyArray<Permission.Info>, SessionNotFound>
  readonly decide: (
    id: Session.Id,
    requestId: string,
    reply: Permission.Reply,
  ) => Effect.Effect<void, SessionNotFound | Permission.PermissionNotFound>
  readonly forms: (id: Session.Id) => Effect.Effect<ReadonlyArray<Form.Info>, SessionNotFound>
  readonly fill: (
    id: Session.Id,
    formId: string,
    answer: Form.Answer,
  ) => Effect.Effect<void, SessionNotFound | Form.FormNotFound | Form.InvalidFormAnswer>
  readonly cancel: (
    id: Session.Id,
    formId: string,
    message?: string,
  ) => Effect.Effect<void, SessionNotFound | Form.FormNotFound>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionRequests") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const bus = yield* Bus.Service
    const sessionLive = yield* SessionLive.Service
    const sessionStore = yield* SessionStore.Service
    const nextId = yield* identifierSequence("ascending")
    const open = new Map<string, Open>()

    const setAsking = (sessionId: Session.Id) =>
      sessionLive.setAsking(
        sessionId,
        [...open.values()].some((request) => request.sessionId === sessionId),
      )

    const tellAsked = ({ sessionId, info }: Open) =>
      Effect.gen(function* () {
        yield* setAsking(sessionId)
        const permission = permissionOf(info)
        const form = formOf(info)

        if (permission !== undefined) yield* bus.publish(Permission.Event.Asked, { sessionId, permission })

        if (form !== undefined) yield* bus.publish(Form.Event.Created, { sessionId, form })
      })

    const tellOver = ({ sessionId, info: { requestId, asked }, told }: Open) =>
      Effect.gen(function* () {
        yield* setAsking(sessionId)

        if (asked.type === "permission")
          return yield* bus.publish(Permission.Event.Replied, {
            sessionId,
            requestId,
            ...(told?.type === "decision" && { reply: told.reply }),
          })

        if (told?.type === "cancelled")
          return yield* bus.publish(Form.Event.Cancelled, { sessionId, formId: requestId })

        return yield* bus.publish(Form.Event.Replied, {
          sessionId,
          formId: requestId,
          ...(told?.type === "answer" && { answer: told.answer }),
        })
      })

    const openOf = (id: Session.Id, requestId: string) => {
      const request = open.get(requestId)

      return request?.sessionId === id ? request : undefined
    }

    const give = (request: Open, answer: Request.Answer, told: Told) => {
      request.told = told

      return Deferred.succeed(request.answered, request.answer(answer))
    }

    const listed = <A>(id: Session.Id, shown: (info: Request.Info) => A | undefined) =>
      Effect.map(requireSession(sessionStore, id), () =>
        [...open.values()].flatMap(({ sessionId, info }) => {
          const item = sessionId === id ? shown(info) : undefined

          return item === undefined ? [] : [item]
        }),
      )

    const settle = (sessionId: Session.Id, call: string) => {
      const settled = [...open.values()].find((request) => request.sessionId === sessionId && request.call === call)

      return settled === undefined ? Effect.void : Deferred.succeed(settled.answered, undefined)
    }

    const ask = (sessionId: Session.Id, call: string, { answer, ...request }: Asks) =>
      Effect.acquireUseRelease(
        Effect.gen(function* () {
          const requestId = `req_${yield* nextId(yield* Clock.currentTimeMillis)}`
          const answered = yield* Deferred.make<Schema.Json | undefined>()
          const opened: Open = { sessionId, info: { requestId, ...request }, call, answered, answer }
          open.set(requestId, opened)
          yield* tellAsked(opened)

          return opened
        }),
        ({ answered }) => Deferred.await(answered),
        (opened) =>
          Effect.andThen(
            Effect.sync(() => open.delete(opened.info.requestId)),
            tellOver(opened),
          ),
      )

    return Service.of({
      report: Effect.fn("SessionRequests.report")((id, { call, asks }) =>
        asks === undefined ? Effect.as(settle(id, call), undefined) : ask(id, call, asks),
      ),
      list: Effect.fn("SessionRequests.list")((id) => listed(id, (info) => info)),
      permissions: Effect.fn("SessionRequests.permissions")((id) => listed(id, permissionOf)),
      decide: Effect.fn("SessionRequests.decide")(function* (id, requestId, reply) {
        yield* requireSession(sessionStore, id)
        const request = openOf(id, requestId)

        const answer =
          request?.info.asked.type === "permission" ? decided(request.info.asked.options, reply) : undefined

        if (
          request === undefined ||
          answer === undefined ||
          !(yield* give(request, answer, { type: "decision", reply: reply.decision }))
        )
          return yield* new Permission.PermissionNotFound({ sessionId: id, requestId })
      }),
      forms: Effect.fn("SessionRequests.forms")((id) => listed(id, formOf)),
      fill: Effect.fn("SessionRequests.fill")(function* (id, formId, answer) {
        yield* requireSession(sessionStore, id)
        const request = openOf(id, formId)
        const notFound = new Form.FormNotFound({ sessionId: id, formId })

        if (request === undefined || request.info.asked.type === "permission") return yield* notFound
        const given = filled(request.info.asked, answer)

        if ("wrong" in given) return yield* new Form.InvalidFormAnswer({ sessionId: id, formId, message: given.wrong })

        if (!(yield* give(request, given, { type: "answer", answer }))) return yield* notFound
      }),
      cancel: Effect.fn("SessionRequests.cancel")(function* (id, formId, message) {
        yield* requireSession(sessionStore, id)
        const request = openOf(id, formId)
        const notFound = new Form.FormNotFound({ sessionId: id, formId })

        if (request === undefined || request.info.asked.type === "permission") return yield* notFound

        if (request.info.asked.type === "question") return yield* Effect.die(new Error("not built yet"))
        const answer = decided(request.info.asked.options, { decision: "reject", message })

        if (answer === undefined || !(yield* give(request, answer, { type: "cancelled" }))) return yield* notFound
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionLive.node, SessionStore.node, PlatformNode.secureRandom],
})
