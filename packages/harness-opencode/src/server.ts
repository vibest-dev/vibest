import * as NodeChildProcessSpawner from "@effect/platform-node-shared/NodeChildProcessSpawner"
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem"
import * as NodePath from "@effect/platform-node-shared/NodePath"
import * as NodeSocket from "@effect/platform-node-shared/NodeSocket"
import { Claim, claimHeaders, hookCall, HttpConnector, makeClient } from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { nodeUnixHttpClient } from "@vibest/client/unix-http.node"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import { Accepted, formatDelivery, parseExecution } from "@vibest/schema/session"
import {
  Cause,
  Config,
  Effect,
  Exit,
  FiberSet,
  Layer,
  Option,
  Predicate,
  Ref,
  Schedule,
  Schema,
  Scope,
  Semaphore,
  Stream,
} from "effect"

import type {
  Context,
  ExecutionEvent,
  Message,
  ModelRef,
  ModelRequestEvent,
  PromptEvent,
  ToolEvent,
} from "./opencode.ts"
import { VERSION } from "./version.ts"

const HARNESS = "opencode"

const EXECUTION_ENDS = ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"]

const { withVibest } = makeClient({ version: VERSION })

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))

const decodeGuardDeny = Schema.decodeUnknownOption(Schema.Struct({ deny: Schema.String }))

const decodeDelivered = Schema.decodeUnknownOption(Schema.Struct({ ids: Schema.Array(Schema.Number) }))

const decodeAccepted = Schema.decodeUnknownOption(Accepted)

type Report =
  | { readonly type: "accepted"; readonly ids: ReadonlyArray<number> }
  | { readonly type: "accepted"; readonly execution: number }
  | { readonly type: "input"; readonly text: string }
  | {
      readonly type: "execution_end"
      readonly text: string
      readonly error?: string
      readonly interrupted?: true
      readonly execution?: number
    }

const conversationOf = (session: string) => session.replace(/^ses_/, "")

const modelName = (model: ModelRef) => `${model.providerID}/${model.id}`

const lastReply = (messages: ReadonlyArray<Message>) => {
  const answer = messages
    .slice(messages.findLastIndex((m) => m.type === "user") + 1)
    .findLast((m) => m.type === "assistant" && (m.content ?? []).some((part) => part.type === "text"))

  return (answer?.content ?? []).flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])).join("")
}

const failureOf = (event: ExecutionEvent) =>
  event.data.error === undefined ? "error" : `${event.data.error.type}: ${event.data.error.message}`

const envString = (name: string) =>
  Effect.map(Config.option(Config.String(name)), (value) => Option.getOrUndefined(value))

const vibestCommand = Layer.effect(
  VibestCommand,
  Config.String("VIBEST_CLI").pipe(
    Config.map((cli) => [cli]),
    Config.withDefault(["vibest"]),
  ),
)

const services = Layer.mergeAll(
  Layout.layer,
  NodeChildProcessSpawner.layer.pipe(Layer.provide(NodeFileSystem.layer)),
  NodeFileSystem.layer,
  Layer.succeed(SocketConnector.Service, (endpoint) => NodeSocket.makeNet({ path: endpoint })),
  Layer.succeed(HttpConnector.Service, nodeUnixHttpClient),
  vibestCommand,
).pipe(Layer.provideMerge(NodePath.layer))

type Services = Layer.Success<typeof services>

const integration = (ctx: Context, sessionId: string) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const layout = yield* Layout
      const scope = yield* Effect.scope
      const run = yield* FiberSet.makeRuntimePromise<Services>()
      const current = yield* Ref.make(Predicate.isString(ctx.options.session) ? ctx.options.session : undefined)
      const processId = yield* Ref.make(yield* envString("VIBEST_PROCESS"))
      const initial = yield* Ref.make(parseExecution(yield* envString("VIBEST_EXECUTION")))
      const bound = yield* Ref.make<number | undefined>(undefined)
      const busy = yield* Ref.make(false)
      const launchModel = yield* Ref.make<ModelRef | undefined>(undefined)
      const taking = yield* Semaphore.make(1)

      const claim = Effect.gen(function* () {
        const session = yield* Ref.get(current)
        const process = yield* Ref.get(processId)

        return Claim.session({
          sessionId,
          pluginVersion: VERSION,
          ...(session !== undefined && { harnessSessionId: conversationOf(session) }),
          ...(process !== undefined && { process }),
        })
      })

      const report = (hook: "hook.prompt" | "hook.executionEnd", event: Report) =>
        Effect.gen(function* () {
          const headers = yield* claimHeaders(yield* claim)

          return yield* hookCall(layout.socket, headers, (client) =>
            client["server.hook"][hook]({ params: { harness: HARNESS }, payload: encodeJson(event) }),
          )
        })

      const ready = (payload: {
        readonly pid?: number
        readonly conversation?: { readonly harness: string; readonly id: string }
      }) =>
        Effect.gen(function* () {
          const answer = yield* withVibest(yield* claim, (client) => client["server.hook"]["hook.ready"]({ payload }), {
            start: false,
          })

          if (answer.process !== undefined) yield* Ref.set(processId, String(answer.process))
        }).pipe(
          Effect.timeout("2 seconds"),
          Effect.retry({
            while: (e) =>
              Predicate.isTagged(e, "ServerUnavailable") ||
              Predicate.isTagged(e, "HttpClientError") ||
              Predicate.isTagged(e, "TimeoutError"),
            schedule: Schedule.spaced("1 second"),
          }),
          Effect.ignore,
        )

      const takeNext = taking.withPermit(
        Effect.gen(function* () {
          const session = yield* Ref.get(current)

          if (session === undefined || (yield* Ref.get(busy)) || (yield* Ref.get(initial)) !== undefined) return

          const taken = yield* withVibest(yield* claim, (client) => client["server.inbox"]["inbox.take"](), {
            start: false,
          })

          if (taken === undefined) return
          yield* Ref.set(busy, true)
          yield* Effect.tryPromise(() =>
            ctx.session.prompt({
              sessionID: session,
              text: `${formatDelivery(taken.detail)}\n\n${taken.content}`,
              metadata: { vibest: { ids: [...taken.ids] } },
              delivery: "queue",
            }),
          ).pipe(Effect.tapError(() => Ref.set(busy, false)))
        }).pipe(Effect.ignore),
      )

      const configuredModel = Effect.tryPromise(() =>
        ctx.model.default({ location: { directory: ctx.location.directory } }),
      ).pipe(
        Effect.map((answer) => answer.data && { providerID: answer.data.providerID, id: answer.data.id }),
        Effect.orElseSucceed(() => undefined),
      )

      const pinLaunchModel = (session: string) =>
        Effect.gen(function* () {
          const model = yield* configuredModel
          yield* Ref.set(launchModel, model)

          if (model !== undefined)
            yield* Effect.tryPromise(() => ctx.session.switchModel({ sessionID: session, model })).pipe(Effect.ignore)
        })

      const modelRefused = (event: ModelRequestEvent) =>
        Effect.gen(function* () {
          const expected = yield* Ref.get(launchModel)

          if (event.kind !== "primary" || event.sessionID !== (yield* Ref.get(current)) || expected === undefined)
            return undefined

          return modelName(event.model) === modelName(expected)
            ? undefined
            : `vibest refused to run the launch prompt on ${modelName(event.model)}: the launch names ${modelName(expected)}`
        })

      const topLevel = (session: string) =>
        Effect.tryPromise(() => ctx.session.get({ sessionID: session })).pipe(
          Effect.map((info) => info.parentID === undefined),
          Effect.orElseSucceed(() => false),
        )

      const prompted = (event: PromptEvent) =>
        Effect.gen(function* () {
          const delivered = decodeDelivered(event.metadata?.vibest)

          if (Option.isSome(delivered)) {
            yield* Ref.set(bound, undefined)
            const exit = yield* report("hook.prompt", { type: "accepted", ids: delivered.value.ids })
            const accepted = Exit.isSuccess(exit) ? decodeAccepted(exit.value) : Option.none()

            if (Option.isSome(accepted)) yield* Ref.set(bound, accepted.value.execution)

            return
          }

          if (event.sessionID !== (yield* Ref.get(current))) {
            if (!(yield* topLevel(event.sessionID))) return
            yield* Ref.set(current, event.sessionID)
            yield* ready({ conversation: { harness: HARNESS, id: conversationOf(event.sessionID) } })
          }

          if (event.prompt.text.trim() === "") return
          const first = yield* Ref.getAndSet(initial, undefined)

          if (first !== undefined) {
            yield* Ref.set(bound, first)
            yield* Ref.set(busy, true)
            yield* pinLaunchModel(event.sessionID)
            yield* report("hook.prompt", { type: "accepted", execution: first })

            return
          }

          if (!(yield* Ref.getAndSet(busy, true))) yield* Ref.set(bound, undefined)
          yield* report("hook.prompt", { type: "input", text: event.prompt.text })
        })

      const ended = (event: ExecutionEvent) =>
        Effect.gen(function* () {
          if (event.data.sessionID !== (yield* Ref.get(current))) return

          if (!EXECUTION_ENDS.includes(event.type)) return yield* Ref.set(busy, true)

          const messages = yield* Effect.tryPromise(() =>
            ctx.session.context({ sessionID: event.data.sessionID }),
          ).pipe(Effect.orElseSucceed((): ReadonlyArray<Message> => []))

          const execution = yield* Ref.getAndSet(bound, undefined)
          yield* Ref.set(initial, undefined)
          yield* Ref.set(launchModel, undefined)
          yield* report("hook.executionEnd", {
            type: "execution_end",
            text: lastReply(messages),
            ...(event.type === "session.execution.failed" && { error: failureOf(event) }),
            ...(event.type === "session.execution.interrupted" && { interrupted: true }),
            ...(execution !== undefined && { execution }),
          })
          yield* Ref.set(busy, false)
          yield* takeNext
        })

      const guarded = (event: ToolEvent) =>
        Effect.gen(function* () {
          const headers = yield* claimHeaders(yield* claim)

          const input = encodeJson({
            tool_name: event.tool,
            tool_input: event.input ?? {},
            cwd: ctx.location.directory,
          })

          const exit = yield* hookCall(layout.socket, headers, (client) =>
            client["server.hook"]["hook.guard"]({ params: { harness: HARNESS }, payload: input }),
          )

          if (Exit.isFailure(exit))
            return `vibest could not check this tool call (${Cause.pretty(exit.cause)}); it is refused.`
          const denied = decodeGuardDeny(exit.value)

          return Option.isSome(denied) && denied.value.deny ? denied.value.deny : undefined
        })

      const registered = (register: () => Promise<{ readonly dispose: () => Promise<void> }>) =>
        Effect.acquireRelease(Effect.promise(register), (registration) =>
          Effect.promise(() => registration.dispose()).pipe(Effect.ignore),
        )

      yield* registered(() =>
        ctx.tool.hook("execute.before", async (event) => {
          const refused = await run(guarded(event))

          if (refused !== undefined) throw new Error(refused)
        }),
      )
      yield* registered(() => ctx.session.hook("prompt", (event) => run(prompted(event).pipe(Effect.ignore))))
      yield* registered(() =>
        ctx.session.hook("model.request", async (event) => {
          const refused = await run(modelRefused(event))

          if (refused !== undefined) throw new Error(refused)
        }),
      )

      const aborted = new AbortController()
      yield* Effect.addFinalizer(() => Effect.sync(() => aborted.abort()))
      yield* Stream.fromAsyncIterable(
        ctx.event.subscribe({ types: ["session.execution.started", ...EXECUTION_ENDS], signal: aborted.signal }),
        (cause) => cause,
      ).pipe(
        Stream.runForEach((event) => ended(event).pipe(Effect.ignore)),
        Effect.ignore,
        Effect.forkIn(scope),
      )

      yield* withVibest(
        yield* claim,
        (client) =>
          client["server.inbox"]
            ["inbox.subscribe"]()
            .pipe(Effect.flatMap((stream) => Stream.runForEach(stream, () => takeNext))),
        { start: false },
      ).pipe(
        Effect.retry({
          while: (e) => Predicate.isTagged(e, "HttpClientError") || Predicate.isTagged(e, "ServerUnavailable"),
          schedule: Schedule.spaced("2 seconds"),
        }),
        Effect.repeat(Schedule.spaced("2 seconds")),
        Effect.ignore,
        Effect.forkIn(scope),
      )

      yield* ready({ pid: process.pid }).pipe(Effect.forkIn(scope))
    }),
  )

export default {
  id: "vibest",
  setup: async (ctx: Context) => {
    const sessionId = process.env.VIBEST_SESSION_ID

    if (!sessionId) return undefined
    const scope = Effect.runSync(Scope.make())
    await Effect.runPromise(Layer.buildWithScope(integration(ctx, sessionId).pipe(Layer.provide(services)), scope))

    return () => Effect.runPromise(Scope.close(scope, Exit.void))
  },
}
