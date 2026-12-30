import type { Harness } from "@vibest/plugin/builtin"
import { Form } from "@vibest/schema/form"
import { Permission } from "@vibest/schema/permission"
import { Session, type SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Context, Deferred, Effect, Fiber, Layer, Predicate, type Schema } from "effect"

import { Bus } from "../bus.ts"
import { PlatformNode } from "../effect/platform.ts"
import { identifierSequence } from "../identifier.ts"
import { SessionLive } from "./live.ts"
import { requireSession, SessionStore } from "./store.ts"

export * as SessionRequests from "./requests.ts"

export const NOBODY_HERE =
  "Nobody is here to answer: this run was scheduled.\nGo on without it, and say in your result what you left out."

const refusal = (asks: Harness.HarnessAsks) =>
  asks.type === "permission" ? asks.answer({ decision: "reject", message: NOBODY_HERE }) : asks.cancelled(NOBODY_HERE)

type Submit = (
  reply: Schema.Json,
  closed: Effect.Effect<boolean>,
) => Effect.Effect<{ message: string; expired: boolean } | undefined>

interface Open {
  readonly sessionId: Session.Id
  readonly requestId: string
  readonly call: string
  asks: Harness.HarnessAsks
  readonly submit?: Submit | undefined
  sending?: boolean
  closed?: boolean
  readonly answered: Deferred.Deferred<Schema.Json | undefined>
  over: Effect.Effect<unknown>
}

export interface OpenRequest {
  readonly sessionId: Session.Id
  readonly requestId: string
  readonly request: Permission.Info | Form.Info
}

export interface Interface {
  readonly open: Effect.Effect<ReadonlyArray<OpenRequest>>
  readonly report: (
    id: Session.Id,
    request: Harness.HarnessRequest,
    submit?: Submit,
  ) => Effect.Effect<Schema.Json | undefined>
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
    const scope = yield* Effect.scope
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
          (request): request is Open & { asks: Extract<Harness.HarnessAsks, { readonly type: T }> } =>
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

      if (settled.sending) {
        settled.closed = true

        return Effect.void
      }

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

    const ask = (sessionId: Session.Id, call: string, asks: Harness.HarnessAsks, submit?: Submit) =>
      Effect.acquireUseRelease(
        Effect.gen(function* () {
          const requestId = `req_${yield* nextId(yield* Clock.currentTimeMillis)}`
          const { asked, over } = told(sessionId, requestId, asks)
          const answered = yield* Deferred.make<Schema.Json | undefined>()
          const opened: Open = { sessionId, requestId, call, asks, answered, over, submit }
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

    const respond = Effect.fnUntraced(
      function* (
        request: Effect.Success<ReturnType<typeof formOf>>,
        reply: Schema.Json,
        over: Effect.Effect<unknown>,
        choices?: Form.Answer,
      ) {
        const { sessionId, requestId: formId, submit } = request
        const missing = new Form.FormNotFound({ sessionId, formId })

        if (request.sending || (yield* Deferred.isDone(request.answered))) return yield* missing

        if (submit !== undefined) {
          request.sending = true

          const failure = yield* submit(
            reply,
            Effect.sync(() => request.closed === true),
          )

          if (failure !== undefined) {
            request.sending = false

            if (failure.expired) yield* settle(sessionId, request.call, true)
            else {
              const { form } = request.asks

              const fields = form.fields.map((field): Form.Field => {
                const value = choices?.[field.key]

                if (field.type === "string" && Predicate.isString(value)) return { ...field, default: value }

                if (field.type === "multiselect" && Array.isArray(value)) return { ...field, default: value }

                return field
              })

              request.asks = { ...request.asks, form: { ...form, fields } }
              yield* bus.publish(Form.Event.Created, { sessionId, form: { id: formId, ...request.asks.form } })
            }

            return yield* new Form.InvalidFormAnswer({ sessionId, formId, message: failure.message })
          }
        }

        if (!(yield* give(request, reply, over))) return yield* missing
      },
      (effect, request) =>
        request.submit === undefined
          ? effect
          : effect.pipe(Effect.forkIn(scope, { startImmediately: true }), Effect.flatMap(Fiber.join)),
    )

    return Service.of({
      open: Effect.sync(() =>
        [...open.values()].map(({ sessionId, requestId, asks }): OpenRequest => ({
          sessionId,
          requestId,
          request: asks.type === "permission" ? { id: requestId, ...asks.permission } : { id: requestId, ...asks.form },
        })),
      ),
      report: Effect.fn("SessionRequests.report")((id, { call, asks }, submit) =>
        asks == null
          ? Effect.as(settle(id, call, asks === null), undefined)
          : Effect.flatMap(sessionStore.unattended(id), (run) => {
              if (run === undefined) return ask(id, call, asks, submit)

              return Effect.succeed(submit === undefined ? refusal(asks) : undefined)
            }),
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

        yield* respond(request, request.asks.answer(answer), over, answer)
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

        yield* respond(request, answer, over)
      }),
    })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Bus.node, SessionLive.node, SessionStore.node, PlatformNode.secureRandom],
})
