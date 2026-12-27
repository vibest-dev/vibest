import type { Harness } from "@vibest/plugin/builtin"
import { Form } from "@vibest/schema/form"
import { Permission } from "@vibest/schema/permission"
import { Session, type SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Effect, Layer, Predicate, type Schema } from "effect"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { identifierSequence } from "../identifier.ts"
import { SessionLive } from "./live.ts"
import { requireSession, SessionStore } from "./store.ts"

export * as SessionRequests from "./requests.ts"

interface Open {
  readonly sessionId: Session.Id
  readonly requestId: string
  readonly call: string
  readonly asks: Harness.HarnessAsks
  readonly answered: Deferred.Deferred<Schema.Json | undefined>
  over: Effect.Effect<unknown>
}

export interface Interface {
  readonly report: (id: Session.Id, request: Harness.HarnessRequest) => Effect.Effect<Schema.Json | undefined>
  readonly list: (id: Session.Id) => Effect.Effect<ReadonlyArray<Harness.HarnessAsks>, SessionNotFound>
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
  ) => Effect.Effect<void, SessionNotFound | Form.FormNotFound | Form.InvalidFormAnswer>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/SessionRequests") {}

const wrongField = ({ key, type, required, when = [], options, custom }: Form.Field, answer: Form.Answer) => {
  const value = answer[key]
  const applies = when.every((given) => (answer[given.key] === given.value) === (given.op === "eq"))

  if (value === undefined) return required && applies ? `${key} has no answer` : undefined

  if (!applies) return `${key} is not asked with these answers`
  const chosen = type === "multiselect" ? value : [value]

  if (!Array.isArray(chosen) || !chosen.every(Predicate.isString))
    return `${key} takes ${type === "multiselect" ? "a list of texts" : "one text"}`

  return options !== undefined && custom !== true && !chosen.every((each) => options.some((o) => o.value === each))
    ? `${key} takes only its options`
    : undefined
}

const wrongIn = (fields: ReadonlyArray<Form.Field>, answer: Form.Answer) =>
  Object.keys(answer)
    .filter((key) => !fields.some((field) => field.key === key))
    .map((key) => `${key} is no field of this form`)
    .concat(fields.flatMap((field) => wrongField(field, answer) ?? []))
    .at(0)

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

    const openOf = <T extends Harness.HarnessAsks["type"]>(id: Session.Id, type: T) =>
      Effect.map(requireSession(sessionStore, id), () =>
        [...open.values()].filter(
          (request): request is Open & { readonly asks: Extract<Harness.HarnessAsks, { readonly type: T }> } =>
            request.sessionId === id && request.asks.type === type,
        ),
      )

    const formOf = Effect.fnUntraced(function* (id: Session.Id, formId: string) {
      const request = (yield* openOf(id, "form")).find(({ requestId }) => requestId === formId)

      return request ?? (yield* new Form.FormNotFound({ sessionId: id, formId }))
    })

    const give = (request: Open, answer: Schema.Json | undefined, over: Effect.Effect<unknown>) =>
      Deferred.completeWith(
        request.answered,
        Effect.sync(() => {
          request.over = over

          return answer
        }),
      )

    const settle = (sessionId: Session.Id, call: string, cancelled: boolean) => {
      const settled = [...open.values()].find((request) => request.sessionId === sessionId && request.call === call)

      if (settled === undefined) return Effect.void

      return give(
        settled,
        undefined,
        cancelled ? bus.publish(Form.Event.Cancelled, { sessionId, formId: settled.requestId }) : settled.over,
      )
    }

    const told = (sessionId: Session.Id, requestId: string, asks: Harness.HarnessAsks) =>
      asks.type === "permission"
        ? {
            asked: bus.publish(Permission.Event.Asked, {
              sessionId,
              permission: { id: requestId, ...asks.permission },
            }),
            over: bus.publish(Permission.Event.Replied, { sessionId, requestId }),
          }
        : {
            asked: bus.publish(Form.Event.Created, { sessionId, form: { id: requestId, ...asks.form } }),
            over: bus.publish(Form.Event.Replied, { sessionId, formId: requestId }),
          }

    const ask = (sessionId: Session.Id, call: string, asks: Harness.HarnessAsks) =>
      Effect.acquireUseRelease(
        Effect.gen(function* () {
          const requestId = `req_${yield* nextId(yield* Clock.currentTimeMillis)}`
          const { asked, over } = told(sessionId, requestId, asks)
          const answered = yield* Deferred.make<Schema.Json | undefined>()
          const opened: Open = { sessionId, requestId, call, asks, answered, over }
          open.set(requestId, opened)
          yield* setAsking(sessionId)
          yield* asked

          return opened
        }),
        ({ answered }) => Deferred.await(answered),
        (opened) =>
          Effect.gen(function* () {
            open.delete(opened.requestId)
            yield* setAsking(sessionId)
            yield* opened.over
          }),
      )

    return Service.of({
      report: Effect.fn("SessionRequests.report")((id, { call, asks }) =>
        asks == null ? Effect.as(settle(id, call, asks === null), undefined) : ask(id, call, asks),
      ),
      list: Effect.fn("SessionRequests.list")((id) =>
        Effect.map(requireSession(sessionStore, id), () =>
          [...open.values()].flatMap(({ sessionId, asks }) => (sessionId === id ? [asks] : [])),
        ),
      ),
      permissions: Effect.fn("SessionRequests.permissions")((id) =>
        Effect.map(openOf(id, "permission"), (all) =>
          all.map(({ requestId, asks }) => ({ id: requestId, ...asks.permission })),
        ),
      ),
      decide: Effect.fn("SessionRequests.decide")(function* (id, requestId, reply) {
        const request = (yield* openOf(id, "permission")).find((each) => each.requestId === requestId)
        const over = bus.publish(Permission.Event.Replied, { sessionId: id, requestId, reply: reply.decision })

        if (
          request === undefined ||
          (reply.decision === "always" && request.asks.permission.always === null) ||
          !(yield* give(request, request.asks.answer(reply), over))
        )
          return yield* new Permission.PermissionNotFound({ sessionId: id, requestId })
      }),
      forms: Effect.fn("SessionRequests.forms")((id) =>
        Effect.map(openOf(id, "form"), (all) => all.map(({ requestId, asks }) => ({ id: requestId, ...asks.form }))),
      ),
      fill: Effect.fn("SessionRequests.fill")(function* (id, formId, answer) {
        const request = yield* formOf(id, formId)
        const message = wrongIn(request.asks.form.fields, answer)

        if (message !== undefined) return yield* new Form.InvalidFormAnswer({ sessionId: id, formId, message })
        const over = bus.publish(Form.Event.Replied, { sessionId: id, formId, answer })

        if (!(yield* give(request, request.asks.answer(answer), over)))
          return yield* new Form.FormNotFound({ sessionId: id, formId })
      }),
      cancel: Effect.fn("SessionRequests.cancel")(function* (id, formId, message) {
        const request = yield* formOf(id, formId)
        const answer = request.asks.cancelled(message)

        if (answer === undefined)
          return yield* new Form.InvalidFormAnswer({
            sessionId: id,
            formId,
            message: "it cannot be declined without words: say what the agent should do instead",
          })
        const over = bus.publish(Form.Event.Cancelled, { sessionId: id, formId })

        if (!(yield* give(request, answer, over))) return yield* new Form.FormNotFound({ sessionId: id, formId })
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionLive.node, SessionStore.node, PlatformNode.secureRandom],
})
