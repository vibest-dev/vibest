import * as NodePath from "@effect/platform-node-shared/NodePath"
import * as NodeSocket from "@effect/platform-node-shared/NodeSocket"
import {
  Claim,
  claimHeaders,
  connect,
  hookCall,
  hookReport,
  HttpConnector,
  withHeaders,
  withVibest,
} from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { nodeUnixHttpClient } from "@vibest/client/unix-http.node"
import { messageOf } from "@vibest/schema/error"
import { changedFacts, type Facts, type Report as StateReport } from "@vibest/schema/harness-state"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import { liveText } from "@vibest/schema/live-text"
import { Accepted, formatDelivery, senderHead, type Taken } from "@vibest/schema/session"
import type { SessionModel } from "@vibest/schema/session-model"
import {
  Cause,
  Config,
  Deferred,
  Effect,
  Exit,
  FiberMap,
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

import { compacts, factsOf, runCommand, switchModel } from "./chat.ts"
import type {
  CompactionEvent,
  Context,
  ExecutionEvent,
  FormEvent,
  Message,
  ModelEvent,
  ModelRef,
  PromptEvent,
  Shown,
  ToolEvent,
  WritingEvent,
} from "./opencode.ts"
import { SCREEN, sessionShown } from "./screen.ts"
import { appendSystem } from "./system.ts"
import { VERSION } from "./version.ts"

const HARNESS = "opencode"

const EXECUTION_ENDS = ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"]

const WRITING = ["session.text.delta", "session.reasoning.started", "session.step.ended"]
const FORMS = ["form.created", "form.replied", "form.cancelled"]
const COMPACTIONS = ["session.compaction.ended", "session.compaction.failed"]

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))

const decodeGuardDeny = Schema.decodeUnknownOption(Schema.Struct({ deny: Schema.String }))

const decodeDelivered = Schema.decodeUnknownOption(Schema.Struct({ ids: Schema.Array(Schema.Number) }))

const decodeAccepted = Schema.decodeUnknownOption(Accepted)

const decodeAnswer = Schema.decodeUnknownOption(
  Schema.Union([
    Schema.Struct({ answer: Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Array(Schema.String)])) }),
    Schema.Struct({ cancelled: Schema.Struct({ message: Schema.optionalKey(Schema.String) }) }),
  ]),
)

type Report =
  | { readonly type: "accepted"; readonly messageIds: ReadonlyArray<number> }
  | { readonly type: "accepted"; readonly executionId: number }
  | { readonly type: "input"; readonly text: string }

const conversationOf = (session: string) => session.replace(/^ses_/, "")

const namedModel = (name: string | undefined): ModelRef | undefined => {
  const slash = name?.indexOf("/") ?? -1

  return name !== undefined && slash > 0 ? { providerID: name.slice(0, slash), id: name.slice(slash + 1) } : undefined
}

const lastReply = (messages: ReadonlyArray<Message>) => {
  const answer = messages
    .slice(messages.findLastIndex((m) => m.type === "user" || m.metadata?.vibest !== undefined) + 1)
    .findLast((m) => m.type === "assistant" && (m.content ?? []).some((part) => part.type === "text"))

  return (answer?.content ?? []).flatMap((part) => (part.type === "text" && part.text ? [part.text] : [])).join("")
}

type HostEvent = ExecutionEvent | WritingEvent | FormEvent | ModelEvent | CompactionEvent

const isWriting = (event: HostEvent): event is WritingEvent => WRITING.includes(event.type)

const isForm = (event: HostEvent): event is FormEvent => FORMS.includes(event.type)

const isCompaction = (event: HostEvent): event is CompactionEvent => COMPACTIONS.includes(event.type)

const isModel = (event: HostEvent): event is ModelEvent => event.type === "session.model.selected"

const failureOf = (event: ExecutionEvent) =>
  event.data.error === undefined ? "error" : `${event.data.error.type}: ${event.data.error.message}`

const envString = (name: string) =>
  Effect.map(Config.option(Config.String(name)), (value) => Option.getOrUndefined(value))

const vibestCommand = Layer.effect(
  VibestCommand,
  Config.String("VIBEST_CLI_PATH").pipe(
    Config.map((cli) => [cli]),
    Config.withDefault(["vibest"]),
  ),
)

const services = Layer.mergeAll(
  Layout.layer,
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
      const screen = yield* Ref.make<Shown | undefined>(undefined)
      const processId = yield* Ref.make(yield* envString("VIBEST_PROCESS_ID"))
      const initial = yield* Ref.make<number | undefined>(undefined)
      const launchOpen = yield* Ref.make(true)
      const missed = yield* Ref.make(false)
      const launched = yield* Deferred.make<void>()
      const bound = yield* Ref.make<number | undefined>(undefined)

      const launch = (execution: number | undefined) =>
        Effect.gen(function* () {
          if (execution !== undefined && (yield* Ref.getAndSet(launchOpen, false)))
            yield* Ref.set((yield* Ref.get(missed)) ? bound : initial, execution)
          yield* Deferred.succeed(launched, undefined)
        })

      const launchDecided = Deferred.await(launched).pipe(
        Effect.timeout("3 seconds"),
        Effect.ignore,
        Effect.andThen(Deferred.succeed(launched, undefined)),
      )

      const busy = yield* Ref.make(false)
      const commanding = yield* Ref.make(false)
      const uncompacted = yield* Ref.make<string | undefined>(undefined)
      const told = yield* Ref.make<Facts>({})
      const asked = yield* Ref.make<number | undefined>(undefined)
      const interrupted = yield* Ref.make<number | undefined>(undefined)
      const taking = yield* Semaphore.make(1)
      const forms = yield* FiberMap.make<string>()

      const claim = Effect.gen(function* () {
        const session = yield* Ref.get(current)
        const process = yield* Ref.get(processId)

        return Claim.session({
          sessionId,
          harness: HARNESS,
          pluginVersion: VERSION,
          ...(session !== undefined && { harnessSessionId: conversationOf(session) }),
          ...(process !== undefined && { process }),
        })
      })

      const report = (event: Report) =>
        Effect.gen(function* () {
          const headers = yield* claimHeaders(yield* claim)

          return yield* hookCall(layout.socket, headers, (client) =>
            client["server.hook"]["hook.prompt"]({ params: { harness: HARNESS }, payload: encodeJson(event) }),
          )
        })

      const ready = (payload: { readonly pid?: number; readonly harnessSessionId?: string }) =>
        Effect.gen(function* () {
          const answer = yield* withVibest(yield* claim, (client) =>
            client["server.hook"]["hook.ready"]({ params: { harness: HARNESS }, payload }),
          )

          if (answer.processId !== undefined) yield* Ref.set(processId, String(answer.processId))

          if (payload.pid !== undefined) yield* launch(answer.executionId)
        }).pipe(
          Effect.timeout("2 seconds"),
          Effect.tapError(() => (payload.pid === undefined ? Effect.void : launch(undefined))),
          Effect.retry({
            while: (e) =>
              Predicate.isTagged(e, "ServerUnavailable") ||
              Predicate.isTagged(e, "HttpClientError") ||
              Predicate.isTagged(e, "TimeoutError"),
            schedule: Schedule.spaced("1 second"),
          }),
          Effect.ignore,
        )

      const topLevel = (session: string) =>
        Effect.tryPromise(() => ctx.session.get({ sessionID: session })).pipe(
          Effect.map((info) => info.parentID === undefined),
          Effect.orElseSucceed(() => false),
        )

      const follow = (session: string) =>
        Effect.gen(function* () {
          if (session === (yield* Ref.get(current))) return true

          if (!(yield* topLevel(session))) return false
          yield* Ref.set(current, session)
          live.clear()
          yield* FiberMap.clear(forms)
          yield* ready({ harnessSessionId: conversationOf(session) })

          return true
        })

      const onScreen = Effect.gen(function* () {
        const session = yield* Ref.get(current)

        return (yield* Ref.get(screen)) ?? (session === undefined ? undefined : { session })
      })

      const conversationAt = (open: string) =>
        Effect.gen(function* () {
          const session = yield* Ref.get(current)

          return session === undefined || open === session || (yield* topLevel(open)) ? open : session
        })

      const openShown = (shown: Shown) =>
        Effect.gen(function* () {
          const open = yield* Effect.tryPromise(() => sessionShown(ctx, shown))

          if (shown.session === undefined) yield* Ref.set(screen, { session: open })

          return yield* conversationAt(open)
        })

      const hand = (session: string, taken: Taken, delivery: "queue" | "steer") => {
        const message = {
          sessionID: session,
          text: `${[...new Set(taken.detail.map((entry) => senderHead(entry.sender)))].join("\n")}\n\n${taken.content}`,
          metadata: { vibest: { ids: [...taken.messageIds] } },
          delivery,
        }

        if (taken.detail.every((entry) => entry.sender.type === "user"))
          return Effect.tryPromise(() => ctx.session.prompt(message))

        return Effect.andThen(
          acknowledge(taken.messageIds),
          Effect.tryPromise(() => ctx.session.synthetic({ ...message, description: formatDelivery(taken.detail) })),
        )
      }

      const takeNext = taking.withPermit(
        Effect.gen(function* () {
          const session = yield* Ref.get(current)
          const shown = yield* onScreen

          if (shown === undefined || (yield* Ref.get(initial)) !== undefined) return
          const turn = yield* Ref.get(busy)

          const taken = yield* withVibest(yield* claim, (client) =>
            client["server.inbox"]["inbox.take"]({ payload: turn ? { turn } : {} }),
          )

          if (taken === undefined) return

          if (turn && session !== undefined) return yield* hand(session, taken, "steer")
          yield* Ref.set(busy, true)
          yield* openShown(shown).pipe(
            Effect.tap(follow),
            Effect.flatMap((open) =>
              taken.command === undefined ? hand(open, taken, "queue") : command(open, taken.messageIds, taken.command),
            ),
            Effect.tapError(() => Ref.set(busy, false)),
          )
        }).pipe(Effect.ignore),
      )

      const settle = Effect.gen(function* () {
        const execution = yield* Ref.get(asked)
        const session = yield* Ref.get(current)

        if (execution === undefined || execution !== (yield* Ref.get(bound)) || session === undefined) return

        if (execution === (yield* Ref.get(interrupted)) || !(yield* Ref.get(busy))) return
        yield* Ref.set(interrupted, execution)
        yield* Effect.tryPromise(() => ctx.session.interrupt({ sessionID: session })).pipe(Effect.ignore)
      })

      const bindAnswer = (exit: Exit.Exit<unknown, unknown>) =>
        Effect.gen(function* () {
          const accepted = Exit.isSuccess(exit) ? decodeAccepted(exit.value) : Option.none()

          if (Option.isSome(accepted)) yield* Ref.set(bound, accepted.value.executionId)
          yield* settle
        })

      const acknowledge = (messageIds: ReadonlyArray<number>) =>
        Effect.gen(function* () {
          yield* launchDecided
          yield* Ref.set(launchOpen, false)
          yield* Ref.set(initial, undefined)
          yield* Ref.set(bound, undefined)
          yield* bindAnswer(yield* report({ type: "accepted", messageIds }))
        })

      const configuredModel = Effect.tryPromise(() =>
        ctx.model.default({ location: { directory: ctx.location.directory } }),
      ).pipe(
        Effect.map((answer) => answer.data && { providerID: answer.data.providerID, id: answer.data.id }),
        Effect.orElseSucceed(() => undefined),
      )

      const named = namedModel(ctx.options.model)

      const launchModel =
        named !== undefined ? Effect.succeed(named) : ctx.options.resume === true ? Effect.void : configuredModel

      const pinLaunchModel = (session: string) =>
        Effect.gen(function* () {
          const model = yield* launchModel

          if (model !== undefined)
            yield* Effect.tryPromise(() => ctx.session.switchModel({ sessionID: session, model })).pipe(Effect.ignore)
        })

      const prompted = (event: PromptEvent) =>
        Effect.gen(function* () {
          const delivered = decodeDelivered(event.metadata?.vibest)

          if (Option.isSome(delivered)) return yield* acknowledge(delivered.value.ids)

          if (!(yield* follow(event.sessionID)) || (yield* Ref.getAndSet(commanding, false))) return

          if (event.prompt.text.trim() === "") return
          yield* launchDecided
          const first = yield* Ref.getAndSet(initial, undefined)

          if (first !== undefined) {
            yield* Ref.set(bound, first)
            yield* Ref.set(busy, true)
            yield* pinLaunchModel(event.sessionID)
            yield* report({ type: "accepted", executionId: first })
            yield* settle

            return
          }

          if (!(yield* Ref.getAndSet(busy, true))) yield* Ref.set(bound, undefined)
          const typed = yield* report({ type: "input", text: event.prompt.text })
          yield* Exit.isSuccess(typed) ? Ref.set(launchOpen, false) : Ref.set(missed, true)
          yield* bindAnswer(typed)
        })

      const live = liveText(
        (written) =>
          run(
            Effect.gen(function* () {
              const headers = yield* claimHeaders(yield* claim)

              return yield* withHeaders(
                Effect.flatMap(connect(layout.socket), (client) =>
                  client["server.hook"]["hook.live"]({ params: { harness: HARNESS }, payload: written }),
                ),
                headers,
              )
            }),
          ),
        (ms, wake) => void setTimeout(wake, ms),
      )

      const writes = (event: WritingEvent) =>
        Effect.map(Ref.get(current), (session) => {
          if (event.data.sessionID !== session) return

          if (event.type === "session.step.ended") live.clear()
          else if (event.type === "session.text.delta") live.add("text", event.data.ordinal, event.data.delta)
          else live.add("reasoning", event.data.ordinal)
        })

      const reporting = yield* Semaphore.make(1)

      const addressed = Effect.gen(function* () {
        const open = (yield* Ref.get(screen))?.session

        return open === undefined ? yield* Ref.get(current) : yield* conversationAt(open)
      })

      const reportState = (switched?: StateReport["switched"]) =>
        Effect.gen(function* () {
          const session = yield* addressed

          const now =
            session === undefined
              ? {}
              : yield* Effect.tryPromise(() => factsOf(ctx, session)).pipe(Effect.orElseSucceed((): Facts => ({})))

          const changed = changedFacts(yield* Ref.getAndUpdate(told, (before) => ({ ...before, ...now })), now)

          if (switched === undefined && Object.keys(changed).length === 0) return
          const payload = { ...changed, ...(switched !== undefined && { switched }) }
          const headers = yield* claimHeaders(yield* claim)
          yield* hookCall(layout.socket, headers, (client) =>
            client["server.hook"]["hook.state"]({ params: { harness: HARNESS }, payload }),
          )
        }).pipe(Effect.ignore, reporting.withPermit)

      const switched = ({ switchId, ...choice }: SessionModel.Switch) =>
        Effect.gen(function* () {
          const shown = yield* onScreen

          if (shown === undefined) return yield* Effect.fail("OpenCode shows no conversation yet")
          const open = yield* openShown(shown)

          if (!(yield* Ref.get(busy))) yield* follow(open)
          yield* Effect.tryPromise({ try: () => switchModel(ctx, open, choice), catch: messageOf })
        }).pipe(
          taking.withPermit,
          Effect.match({ onSuccess: () => null, onFailure: messageOf }),
          Effect.flatMap((failure) => reportState({ switchId, failure })),
        )

      const compacted = ({ data: { sessionID, reason, error } }: CompactionEvent) =>
        Effect.gen(function* () {
          if (sessionID !== (yield* Ref.get(current))) return

          if (reason === "manual") yield* Ref.set(uncompacted, error?.message)
          yield* reportState()
        })

      const command = (session: string, messageIds: ReadonlyArray<number>, order: NonNullable<Taken["command"]>) =>
        Effect.gen(function* () {
          yield* acknowledge(messageIds)
          yield* Ref.set(commanding, !compacts(order))

          const failure = yield* Effect.tryPromise({
            try: () => runCommand(ctx, session, order),
            catch: messageOf,
          }).pipe(Effect.match({ onSuccess: () => undefined, onFailure: (text) => text }))

          if ((yield* Ref.getAndSet(commanding, false)) || failure !== undefined)
            yield* Effect.forkIn(closed({ reply: "", own: true, ...(failure !== undefined && { failure }) }), scope)
        })

      const closed = (end: Schema.JsonObject): Effect.Effect<void, unknown, Services> =>
        Effect.gen(function* () {
          if ((yield* Ref.get(asked)) === (yield* Ref.get(bound))) yield* Ref.set(asked, undefined)
          const executionId = yield* Ref.getAndSet(bound, undefined)
          yield* Ref.set(initial, undefined)
          const headers = yield* claimHeaders(yield* claim)

          const payload = encodeJson({
            type: "execution.end",
            ...end,
            ...(executionId !== undefined && { executionId }),
          })

          yield* hookReport(layout.socket, headers, (client) =>
            client["server.hook"]["hook.executionEnd"]({ params: { harness: HARNESS }, payload }),
          )
          yield* Ref.set(busy, false)
          yield* takeNext
          yield* reportState()
        }).pipe(Effect.provideService(Scope.Scope, scope))

      const ended = (event: ExecutionEvent) =>
        Effect.gen(function* () {
          if (event.data.sessionID !== (yield* Ref.get(current))) return

          if (!EXECUTION_ENDS.includes(event.type)) return yield* Effect.andThen(Ref.set(busy, true), settle)

          live.clear()

          const messages = yield* Effect.tryPromise(() =>
            ctx.session.context({ sessionID: event.data.sessionID }),
          ).pipe(Effect.orElseSucceed((): ReadonlyArray<Message> => []))

          const uncompactedFor = yield* Ref.getAndSet(uncompacted, undefined)
          const failure = event.type === "session.execution.failed" ? failureOf(event) : uncompactedFor

          yield* closed({
            reply: lastReply(messages),
            ...(failure !== undefined && { failure }),
            ...(event.type === "session.execution.interrupted" && { interrupted: true }),
          })
        })

      const askedBy = (session: string) =>
        Effect.gen(function* () {
          const conversation = yield* Ref.get(current)

          if (session === conversation) return {}
          const { parentID, agent } = yield* Effect.tryPromise(() => ctx.session.get({ sessionID: session }))

          return parentID !== undefined && parentID === conversation ? { subagent: agent ?? "subagent" } : undefined
        })

      const questioned = (event: FormEvent) =>
        Effect.gen(function* () {
          if (event.type !== "form.created") return yield* FiberMap.remove(forms, event.data.id)
          const { id, sessionID, title, fields } = event.data.form
          const by = yield* askedBy(sessionID)

          if (by === undefined) return
          const payload = encodeJson({ id, title, fields, ...by })

          const answered = withVibest(yield* claim, (client) =>
            client["server.hook"]["hook.request"]({ params: { harness: HARNESS }, payload }),
          ).pipe(
            Effect.map(decodeAnswer),
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.void,
                onSome: (given) =>
                  Effect.tryPromise(() =>
                    "answer" in given
                      ? ctx.session.form.reply({ sessionID, formID: id, answer: given.answer })
                      : ctx.session.form.cancel({ sessionID, formID: id, ...given.cancelled }),
                  ),
              }),
            ),
            Effect.retry({
              while: (e) =>
                ["ServerUnavailable", "ServerStopping", "HttpClientError", "UnknownError"].some((tag) =>
                  Predicate.isTagged(e, tag),
                ),
              schedule: Schedule.spaced("1 second"),
            }),
            Effect.ignore,
          )

          yield* FiberMap.run(forms, id, answered)
        })

      const guarded = (event: ToolEvent) =>
        Effect.gen(function* () {
          const headers = yield* claimHeaders(yield* claim)

          if (event.sessionID === (yield* Ref.get(current))) live.clear()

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
        ctx.rpc.register(SCREEN, {
          shown: async (shown) => {
            await run(Ref.set(screen, shown))
            void run(Deferred.await(launched).pipe(Effect.andThen(takeNext)))

            return {}
          },
        }),
      )
      yield* registered(() =>
        ctx.tool.hook("execute.before", async (event) => {
          const refused = await run(guarded(event))

          if (refused !== undefined) throw new Error(refused)
        }),
      )
      yield* registered(() => ctx.session.hook("prompt", (event) => run(prompted(event).pipe(Effect.ignore))))

      const aborted = new AbortController()
      yield* Effect.addFinalizer(() => Effect.sync(() => aborted.abort()))
      yield* Stream.fromAsyncIterable(
        ctx.event.subscribe({
          types: [
            "session.execution.started",
            "session.model.selected",
            ...EXECUTION_ENDS,
            ...WRITING,
            ...FORMS,
            ...COMPACTIONS,
          ],
          signal: aborted.signal,
        }),
        (cause) => cause,
      ).pipe(
        Stream.runForEach((event) => {
          if (isWriting(event)) return writes(event)

          if (isForm(event)) return questioned(event).pipe(Effect.ignore)

          if (isCompaction(event)) return compacted(event)

          if (isModel(event))
            return Effect.flatMap(addressed, (session) =>
              event.data.sessionID === session ? reportState() : Effect.void,
            )

          return ended(event).pipe(Effect.ignore)
        }),
        Effect.ignore,
        Effect.forkIn(scope),
      )

      const subscription = withVibest(yield* claim, (client) =>
        client["server.inbox"]["inbox.subscribe"]().pipe(
          Effect.tap(() => Effect.andThen(Ref.set(told, {}), reportState())),
          Effect.flatMap((stream) =>
            Stream.runForEach(stream, (signal) => {
              switch (signal.type) {
                case "interrupt":
                  return Effect.andThen(Ref.set(asked, signal.executionId), settle)
                case "wake":
                  return Effect.andThen(
                    signal.switchModel === undefined ? Effect.void : switched(signal.switchModel),
                    takeNext,
                  )
              }
            }),
          ),
        ),
      ).pipe(
        Effect.retry({
          while: (e) => Predicate.isTagged(e, "HttpClientError") || Predicate.isTagged(e, "ServerUnavailable"),
          schedule: Schedule.spaced("2 seconds"),
        }),
        Effect.repeat(Schedule.spaced("2 seconds")),
        Effect.ignore,
      )

      yield* Deferred.await(launched).pipe(Effect.andThen(subscription), Effect.forkIn(scope))
      yield* ready({ pid: process.pid }).pipe(Effect.forkIn(scope))
    }),
  )

export default {
  id: "vibest",
  setup: async (ctx: Context) => {
    const sessionId = process.env.VIBEST_SESSION_ID

    if (!sessionId) return undefined
    const system = await appendSystem(ctx)
    const scope = Effect.runSync(Scope.make())
    await Effect.runPromise(Layer.buildWithScope(integration(ctx, sessionId).pipe(Layer.provide(services)), scope))

    return async () => {
      await Effect.runPromise(Scope.close(scope, Exit.void))
      await system?.dispose()
    }
  },
}
