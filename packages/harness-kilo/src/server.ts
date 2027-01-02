import * as NodePath from "@effect/platform-node-shared/NodePath"
import * as NodeSocket from "@effect/platform-node-shared/NodeSocket"
import {
  Claim,
  claimHeaders,
  clientLayer,
  decodeAccepted,
  decodeDeliveredIds,
  encodeJson,
  harnessHooks,
  subscribeInbox,
  withVibest,
} from "@vibest/client/client"
import { nodeUnixHttpClient } from "@vibest/client/unix-http.node"
import { Layout } from "@vibest/schema/layout"
import { senderHead } from "@vibest/schema/session"
import {
  Effect,
  Exit,
  FiberMap,
  FiberSet,
  Layer,
  Option,
  Predicate,
  Result,
  Schedule,
  Schema,
  Scope,
  Semaphore,
} from "effect"
import { Base64 } from "effect/encoding"

import type { Event, Message, Options, Part, PluginInput } from "./kilo.ts"
import { modelOf } from "./model.ts"
import { VERSION } from "./version.ts"

const HARNESS = "kilo"

const ABORTED = "MessageAbortedError"

const decodeReply = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({ answers: Schema.Array(Schema.Array(Schema.String)) }),
    Schema.Struct({ rejected: Schema.Literal(true) }),
  ]),
)

interface Failed {
  readonly failure?: string
  readonly status?: number
  readonly interrupted?: true
}

const failedBy = ({ name, data }: NonNullable<Message["info"]["error"]>): Failed =>
  name === ABORTED
    ? { interrupted: true }
    : { failure: data?.message ?? name, ...(data?.statusCode !== undefined && { status: data.statusCode }) }

const services = clientLayer((endpoint) => NodeSocket.makeNet({ path: endpoint }), nodeUnixHttpClient).pipe(
  Layer.provideMerge(NodePath.layer),
)

type Services = Layer.Success<typeof services>

type Handlers = {
  readonly message: (sessionID: string, messageID: string, parts: ReadonlyArray<Part>) => Promise<void>
  readonly event: (event: Event) => Promise<void>
  readonly guard: (sessionID: string, tool: string, args: Schema.Json) => Promise<string | undefined>
}

const textOf = (parts: ReadonlyArray<Part>) =>
  parts.flatMap((part) => (part.type === "text" && !part.synthetic && part.text ? [part.text] : [])).join("")

const replyIn = (messages: ReadonlyArray<Message>) => {
  const turn = messages.slice(messages.findLastIndex(({ info }) => info.role === "user") + 1)
  const answer = turn.findLast(({ parts }) => textOf(parts) !== "")

  return answer === undefined ? "" : textOf(answer.parts)
}

const outcomeOf = (messages: ReadonlyArray<Message>, first: string | undefined, errored: Failed | undefined) => {
  const from = messages.findIndex(({ info }) => info.id === first)
  const last = from < 0 ? undefined : messages.slice(from).findLast(({ info }) => info.role === "assistant")

  if (errored?.interrupted === true || last === undefined) return errored

  return last.info.error === undefined ? undefined : failedBy(last.info.error)
}

const integration = (
  { client, directory }: PluginInput,
  options: Options,
  sessionId: string,
  processId: string | undefined,
  ready: (handlers: Handlers) => void,
) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const layout = yield* Layout
      const scope = yield* Effect.scope
      const run = yield* FiberSet.makeRuntimePromise<Services>()
      const hooks = harnessHooks(layout.socket, HARNESS)
      const questions = yield* FiberMap.make<string>()
      const taking = yield* Semaphore.make(1)
      const waiting = new Set<string>()

      let current = options.session
      let running = processId
      let initial: number | undefined
      let bound: number | undefined
      let asked: number | undefined
      let busy = false
      let started: string | undefined
      let unmodelled = true
      let failed: Failed | undefined

      const claim = () =>
        Claim.session({
          sessionId,
          harness: HARNESS,
          pluginVersion: VERSION,
          ...(current !== undefined && { harnessSessionId: current }),
          ...(running !== undefined && { process: running }),
        })

      const headers = Effect.suspend(() => claimHeaders(claim()))

      const report = (event: Schema.JsonObject) =>
        Effect.flatMap(headers, (h) =>
          hooks.prompt(h, { ...event, ...(current !== undefined && { harnessSessionId: current }) }),
        )

      const abort = Effect.suspend(() => {
        const id = current

        if (id === undefined || !busy || asked === undefined || asked !== bound) return Effect.void
        asked = undefined

        return Effect.tryPromise(() => client.session.abort({ path: { id } })).pipe(Effect.ignore)
      })

      const bind = (exit: Exit.Exit<unknown, unknown>) => {
        const accepted = Exit.isSuccess(exit) ? decodeAccepted(exit.value) : Option.none()

        if (Option.isSome(accepted)) bound = accepted.value.executionId

        return abort
      }

      const returned = (messageIds: ReadonlyArray<number>) =>
        report({ type: "accepted", messageIds, refused: true, draft: true })

      const opened = Effect.gen(function* () {
        if (current !== undefined) return current
        const created = yield* Effect.tryPromise(() => client.session.create({ body: {} }))
        const id = created.data?.id

        if (id === undefined) return yield* Effect.fail("Kilo created no conversation")
        current = id
        yield* Effect.tryPromise(() =>
          client._client.post({
            url: "/tui/select-session",
            body: { sessionID: id },
            headers: { "content-type": "application/json" },
          }),
        )

        return id
      })

      const send = (id: string, part: Part) =>
        Effect.tryPromise(() =>
          client.session.promptAsync({
            path: { id },
            body: { parts: [part], ...(unmodelled && modelOf(options.model)) },
          }),
        ).pipe(Effect.filterOrFail(({ error }) => error === undefined))

      const takeNext = taking.withPermit(
        Effect.gen(function* () {
          if (initial !== undefined) return
          const turn = busy

          const taken = yield* withVibest(claim(), (vibest) =>
            vibest["server.inbox"]["inbox.take"]({ payload: turn ? { turn } : {} }),
          )

          if (taken === undefined) return
          busy = true

          const text = `${[...new Set(taken.detail.map((entry) => senderHead(entry.sender)))].join("\n")}\n\n${taken.content}`

          yield* opened.pipe(
            Effect.flatMap((id) =>
              send(id, { type: "text", text, metadata: { vibest: { ids: [...taken.messageIds] } } }),
            ),
            Effect.tapError(() =>
              Effect.suspend(() => {
                busy = turn

                return returned(taken.messageIds)
              }),
            ),
          )
        }).pipe(Effect.ignore),
      )

      const announce = (pid: number | undefined) =>
        withVibest(claim(), (vibest) =>
          vibest["server.hook"]["hook.ready"]({
            params: { harness: HARNESS },
            payload: pid === undefined ? { harnessSessionId: current } : { pid },
          }),
        )

      const launched = Effect.runPromise(
        announce(process.pid).pipe(
          Effect.tap((answer) =>
            Effect.sync(() => {
              if (answer.processId !== undefined) running = String(answer.processId)
              initial = answer.executionId
            }),
          ),
          Effect.timeout("5 seconds"),
          Effect.ignore,
          Effect.provide(services),
        ),
      )

      const topLevel = (id: string) =>
        Effect.tryPromise(() => client.session.get({ path: { id } })).pipe(
          Effect.map(({ data }) => data !== undefined && data.parentID === undefined),
          Effect.orElseSucceed(() => false),
        )

      const message = (sessionID: string, messageID: string, parts: ReadonlyArray<Part>) =>
        Effect.gen(function* () {
          if (sessionID !== current) {
            if (!(yield* topLevel(sessionID))) return
            current = sessionID
            waiting.clear()
            yield* announce(undefined).pipe(Effect.ignore)
          }

          yield* Effect.promise(() => launched)

          const delivered = Option.getOrUndefined(
            Option.firstSomeOf(parts.map((part) => decodeDeliveredIds(part.metadata?.vibest))),
          )

          const typed = textOf(parts)

          if (delivered === undefined && typed === "") return
          const first = initial
          initial = undefined
          const idle = !busy
          busy = true
          started ??= messageID
          unmodelled = false

          if (bound !== undefined) waiting.add(messageID)

          if (delivered !== undefined) {
            yield* bind(yield* report({ type: "accepted", messageIds: delivered.ids }))
          } else if (first !== undefined) {
            bound = first
            yield* report({ type: "accepted", executionId: first })
            yield* abort
          } else if (idle) yield* bind(yield* report({ type: "input", text: typed }))
        })

      const messagesOf = (id: string) =>
        Effect.tryPromise(() => client.session.messages({ path: { id } })).pipe(
          Effect.map(({ data = [] }) => data),
          Effect.orElseSucceed((): ReadonlyArray<Message> => []),
        )

      const ended = (id: string) =>
        Effect.gen(function* () {
          if (!busy || (waiting.size > 0 && failed?.interrupted !== true)) return
          const errored = failed
          const executionId = bound
          const first = started
          failed = undefined
          bound = undefined
          initial = undefined
          asked = undefined
          started = undefined
          waiting.clear()
          const messages = yield* messagesOf(id)
          const end = outcomeOf(messages, first, errored)
          busy = false
          yield* hooks.executionEnd(
            yield* headers,
            { reply: replyIn(messages), harnessSessionId: id, ...end },
            executionId,
          )
          yield* takeNext
        }).pipe(Effect.provideService(Scope.Scope, scope))

      const answered = (id: string, reply: Option.Option.Value<ReturnType<typeof decodeReply>>) =>
        Effect.tryPromise(() =>
          client._client.post({
            url: "answers" in reply ? "/question/{requestID}/reply" : "/question/{requestID}/reject",
            path: { requestID: id },
            ...("answers" in reply && { body: { answers: reply.answers } }),
            headers: { "content-type": "application/json" },
          }),
        )

      const event = (event: Event) =>
        Effect.gen(function* () {
          if (event.type === "question.replied" || event.type === "question.rejected")
            return yield* FiberMap.remove(questions, event.properties.requestID)

          if (event.type === "message.updated") {
            const { role, sessionID, parentID } = event.properties.info

            if (role === "assistant" && sessionID === current && parentID !== undefined) waiting.delete(parentID)

            return
          }

          const { sessionID } = event.properties

          if (event.type === "question.asked") {
            const { id, questions: asks } = event.properties
            const subagent = event.properties.sessionID !== current
            const payload = encodeJson({ id, questions: asks, ...(subagent && { subagent: "subagent" }) })

            const request = withVibest(claim(), (vibest) =>
              vibest["server.hook"]["hook.request"]({ params: { harness: HARNESS }, payload }),
            ).pipe(
              Effect.flatMap((answer) =>
                Option.match(decodeReply(answer), {
                  onNone: () => Effect.void,
                  onSome: (reply) => answered(id, reply),
                }),
              ),
              Effect.retry({
                while: (e) => ["ServerUnavailable", "HttpClientError"].some((tag) => Predicate.isTagged(e, tag)),
                schedule: Schedule.spaced("1 second"),
              }),
              Effect.ignore,
            )

            yield* FiberMap.run(questions, id, request)

            return
          }

          if (sessionID !== current || sessionID === undefined) return

          if (event.type === "session.idle") return yield* ended(sessionID)
          const error = event.properties.error

          if (error === undefined) return

          failed = failedBy(error)
        })

      const inOrder = yield* Semaphore.make(1)

      ready({
        message: (sessionID, messageID, parts) =>
          run(message(sessionID, messageID, parts).pipe(inOrder.withPermit, Effect.ignore)),
        event: (input) => run(event(input).pipe(inOrder.withPermit, Effect.ignore)),
        guard: (sessionID, tool, args) =>
          run(
            Effect.flatMap(headers, (h) =>
              hooks.guard(h, {
                tool_name: tool,
                tool_input: args ?? {},
                cwd: directory,
              }),
            ),
          ),
      })

      const subscription = Effect.suspend(() =>
        subscribeInbox(Effect.succeed(claim()), {
          onConnected: Effect.void,
          onInterrupt: (executionId) =>
            Effect.suspend(() => {
              asked = executionId

              return abort
            }),
          onWake: () => takeNext,
        }),
      ).pipe(
        Effect.retry({
          while: (e) => Predicate.isTagged(e, "HttpClientError") || Predicate.isTagged(e, "ServerUnavailable"),
          schedule: Schedule.spaced("2 seconds"),
        }),
        Effect.repeat(Schedule.spaced("2 seconds")),
        Effect.ignore,
      )

      yield* Effect.promise(() => launched).pipe(Effect.andThen(subscription), Effect.forkIn(scope))
    }),
  )

export default async (input: PluginInput, options: Options = {}) => {
  const sessionId = process.env.VIBEST_SESSION_ID

  if (!sessionId) return {}
  const scope = Effect.runSync(Scope.make())
  let handlers: Handlers | undefined

  await Effect.runPromise(
    Layer.buildWithScope(
      integration(input, options, sessionId, process.env.VIBEST_PROCESS_ID, (ready) => {
        handlers = ready
      }).pipe(Layer.provide(services)),
      scope,
    ),
  )
  const decoded = Base64.decodeString(options.systemBase64 ?? "")
  const system = Result.isSuccess(decoded) ? decoded.success : ""

  return {
    "chat.message": async (
      { sessionID }: { readonly sessionID: string },
      output: { readonly message: { readonly id: string }; readonly parts: ReadonlyArray<Part> },
    ) => handlers?.message(sessionID, output.message.id, output.parts),
    event: async ({ event }: { readonly event: Event }) => {
      if (/^(message\.updated|session\.(error|idle)|question\.)/.test(event.type)) void handlers?.event(event)
    },
    "tool.execute.before": async (
      { tool, sessionID }: { readonly tool: string; readonly sessionID: string },
      { args }: { readonly args: Schema.Json },
    ) => {
      const refused = await handlers?.guard(sessionID, tool, args)

      if (refused !== undefined) throw new Error(refused)
    },
    "experimental.chat.system.transform": async (_input: Schema.Json, output: { readonly system: Array<string> }) => {
      if (system) output.system.push(system)
    },
    dispose: () => Effect.runPromise(Scope.close(scope, Exit.void)),
  }
}
