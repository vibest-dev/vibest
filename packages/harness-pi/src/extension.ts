import path from "node:path"
import url from "node:url"
import util from "node:util"

import type {
  AgentEndEvent,
  ExtensionAPI,
  ExtensionContext,
  ExtensionUIDialogOptions,
} from "@earendil-works/pi-coding-agent"
import { Text } from "@earendil-works/pi-tui"
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem"
import * as NodePath from "@effect/platform-node-shared/NodePath"
import * as NodeSocket from "@effect/platform-node-shared/NodeSocket"
import {
  Claim,
  claimHeaders,
  type ClientServices,
  connect,
  hookCall,
  hookReport,
  HttpConnector,
  withVibest,
  withHeaders,
} from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { nodeUnixHttpClient } from "@vibest/client/unix-http.node"
import type { Chat } from "@vibest/schema/chat"
import { Config as ConfigFile } from "@vibest/schema/config"
import { ConfigWorktree } from "@vibest/schema/config/worktree"
import { messageOf } from "@vibest/schema/error"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import { liveText } from "@vibest/schema/live-text"
import { Detail, Taken } from "@vibest/schema/session"
import type { Transcript } from "@vibest/schema/transcript"
import {
  Cause,
  Config,
  Deferred,
  Effect,
  Exit,
  FiberSet,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Ref,
  Schedule,
  Schema,
  Scope,
  Semaphore,
  Stream,
} from "effect"

import { deliveryText } from "./delivery-text.ts"
import { Pi } from "./pi.ts"
import { VERSION } from "./version.ts"

export const skillsDir = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "skills")

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))

const decodeGuardDeny = Schema.decodeUnknownOption(Schema.Struct({ deny: Schema.String }))

const decodeVibestDetails = Schema.decodeUnknownOption(Schema.Struct({ ids: Schema.Array(Schema.Number) }))

const decodeAccepted = Schema.decodeUnknownOption(Schema.Struct({ executionId: Schema.Number }))

const decodeAnswer = Schema.decodeUnknownOption(Schema.Struct({ chosen: Schema.NullOr(Schema.String) }))

const vibestMessageOf = (taken: Taken) => ({
  customType: "vibest",
  content: taken.content,
  display: true,
  details: { ids: taken.messageIds, detail: taken.detail },
})

const decodeDetail = Schema.decodeUnknownOption(Schema.Array(Detail))

const guarded = (sessionId: string) =>
  Effect.gen(function* () {
    const pi = yield* Pi
    const layout = yield* Layout
    yield* pi.handle("tool_call", (e, ctx) =>
      Effect.gen(function* () {
        const headers = yield* claimHeaders(Claim.session({ sessionId, harness: "pi", pluginVersion: VERSION }))
        const input = encodeJson({ tool_name: e.toolName, tool_input: e.input, cwd: ctx.cwd })

        const exit = yield* hookCall(layout.socket, headers, (client) =>
          client["server.hook"]["hook.guard"]({ params: { harness: "pi" }, payload: input }),
        )

        if (Exit.isFailure(exit))
          return {
            block: true,
            reason: `vibest could not check this tool call (${Cause.pretty(exit.cause)}); it is refused.`,
          }
        const denied = decodeGuardDeny(exit.value)

        return Option.isSome(denied) && denied.value.deny ? { block: true, reason: denied.value.deny } : undefined
      }),
    )
  })

type AgentMessage = AgentEndEvent["messages"][number]

type AssistantMessage = Extract<AgentMessage, { readonly role: "assistant" }>

const lastReply = (messages: ReadonlyArray<AgentMessage>) => {
  const message = messages.findLast((m): m is AssistantMessage => m.role === "assistant")
  const text = (message?.content ?? []).flatMap((c) => (c.type === "text" ? [c.text] : [])).join("")

  return { text, error: message?.stopReason === "error" ? message.errorMessage || "error" : "" }
}

const claimOf = (sessionId: string, ctx: ExtensionContext, current?: string) =>
  Claim.session({
    sessionId,
    harness: "pi",
    harnessSessionId: ctx.sessionManager.getSessionId(),
    pluginVersion: VERSION,
    ...(current !== undefined && { process: current }),
  })

const piHeaders = (sessionId: string, ctx: ExtensionContext, current?: string) =>
  claimHeaders(claimOf(sessionId, ctx, current))

type Role = Layer.Layer<never, Config.ConfigError, Pi | ClientServices | FileSystem.FileSystem>

const interruption = Effect.gen(function* () {
  const bound = yield* Ref.make<number | undefined>(undefined)
  const initialPending = yield* Ref.make<number | undefined>(undefined)
  const launchOpen = yield* Ref.make(true)
  const missed = yield* Ref.make(false)
  const launched = yield* Deferred.make<void>()

  const launch = (execution: number | undefined) =>
    Effect.gen(function* () {
      if (execution !== undefined && (yield* Ref.getAndSet(launchOpen, false))) {
        yield* Ref.set(bound, execution)

        if (!(yield* Ref.get(missed))) yield* Ref.set(initialPending, execution)
      }

      yield* Deferred.succeed(launched, undefined)
    })

  const initial = Deferred.await(launched).pipe(
    Effect.timeout("3 seconds"),
    Effect.ignore,
    Effect.andThen(Deferred.succeed(launched, undefined)),
    Effect.andThen(Ref.getAndSet(initialPending, undefined)),
  )

  const reported = (exit: Exit.Exit<unknown, unknown>) =>
    Exit.isSuccess(exit) ? Ref.set(launchOpen, false) : Ref.set(missed, true)

  const asked = yield* Ref.make<number | undefined>(undefined)
  const aborted = yield* Ref.make<number | undefined>(undefined)

  const settle = (ctx: ExtensionContext) =>
    Effect.gen(function* () {
      const execution = yield* Ref.get(asked)

      if (execution === undefined || execution !== (yield* Ref.get(bound))) return

      if (execution === (yield* Ref.get(aborted)) || ctx.isIdle()) return
      yield* Ref.set(aborted, execution)
      ctx.abort()
    })

  const interrupt = (execution: number, ctx: ExtensionContext) => Effect.andThen(Ref.set(asked, execution), settle(ctx))

  const ended = Effect.gen(function* () {
    if ((yield* Ref.get(asked)) === (yield* Ref.get(bound))) yield* Ref.set(asked, undefined)
  })

  return { bound, initialPending, launchOpen, launched, launch, initial, reported, settle, interrupt, ended }
})

type Interruption = Effect.Success<typeof interruption>

const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const

const effortsOf = (model: ExtensionContext["model"]) =>
  model?.reasoning === true
    ? LEVELS.filter((level) => {
        const mapped = model.thinkingLevelMap?.[level]

        return mapped !== null && (mapped !== undefined || (level !== "xhigh" && level !== "max"))
      })
    : []

const TURN_BEGINS = "1 second"

const COMPACT = { name: "compact", description: "Compact the conversation" }

const TERMINAL_COMMANDS = [
  "settings",
  "model",
  "tree",
  "thinking",
  "scoped-models",
  "export",
  "import",
  "share",
  "bug",
  "copy",
  "name",
  "session",
  "changelog",
  "hotkeys",
  "fork",
  "clone",
  "trust",
  "login",
  "logout",
  "new",
  "resume",
  "reload",
  "quit",
]

const chatting = Effect.fn("chatting")(function* (sessionId: string, processId: Ref.Ref<string | undefined>) {
  const pi = yield* Pi
  const layout = yield* Layout
  const commanded = yield* Ref.make<string | undefined>(undefined)
  const reporting = yield* Semaphore.make(1)

  const send = (ctx: ExtensionContext, payload: Chat.Report) =>
    Effect.gen(function* () {
      const headers = yield* piHeaders(sessionId, ctx, yield* Ref.get(processId))

      yield* hookCall(layout.socket, headers, (client) =>
        client["server.hook"]["hook.chat"]({ params: { harness: "pi" }, payload }),
      )
    }).pipe(Effect.ignore)

  const report = (ctx: ExtensionContext) =>
    Effect.gen(function* () {
      if (ctx.mode !== "tui") return
      const { model } = ctx
      const usage = ctx.getContextUsage()
      const commands = yield* pi.commands
      const builtin = commands.filter(({ sourceInfo }) => sourceInfo.source === "builtin")

      yield* send(ctx, {
        model: model === undefined ? null : { provider: model.provider, model: model.id },
        effort: model?.reasoning === true ? (ctx.thinkingLevel ?? null) : null,
        efforts: effortsOf(model),
        context: usage === undefined ? null : { tokens: usage.tokens, window: usage.contextWindow },
        commands: [
          COMPACT,
          ...commands
            .filter((command) => !builtin.includes(command))
            .map(({ name, description }) => ({ name, description: description ?? "" })),
        ],
        terminalCommands: [...TERMINAL_COMMANDS, ...builtin.map(({ name }) => name)],
      })
    }).pipe(
      Effect.catchCause(() => Effect.void),
      reporting.withPermit,
    )

  const compact = (ctx: ExtensionContext, instructions: string) =>
    Effect.callback<void, Error>((resume) =>
      ctx.compact({
        ...(instructions !== "" && { customInstructions: instructions }),
        onComplete: () => resume(Effect.void),
        onError: (error) => resume(Effect.fail(error)),
      }),
    )

  const obey = (control: Chat.Control, ctx: ExtensionContext) =>
    Effect.gen(function* () {
      switch (control.type) {
        case "model": {
          const model = ctx.modelRegistry.find(control.provider ?? "", control.model)

          if (model === undefined) return yield* Effect.fail(`Pi has no model ${control.model}`)

          if (!(yield* pi.setModel(model))) return yield* Effect.fail(`Pi is not signed in to ${model.provider}`)

          return
        }

        case "effort": {
          const level = LEVELS.find((each) => each === control.effort)

          return level === undefined
            ? yield* Effect.fail(`Pi has no effort ${control.effort}`)
            : yield* pi.setThinkingLevel(level)
        }

        case "command": {
          if (control.name === COMPACT.name) return yield* compact(ctx, control.args)
          const text = `/${control.name} ${control.args}`.trim()
          yield* Ref.set(commanded, text)

          return yield* pi.sendUserMessage(text, { expandPromptTemplates: true, deliverAs: "followUp" })
        }
      }
    })

  const ordered = ({ controlId, control }: Chat.Order, ctx: ExtensionContext) =>
    obey(control, ctx).pipe(
      Effect.matchCause({
        onSuccess: (): Chat.Outcome => ({ controlId, status: "done", text: null }),
        onFailure: (cause): Chat.Outcome => ({ controlId, status: "failed", text: messageOf(Cause.squash(cause)) }),
      }),
      Effect.tap(() => report(ctx)),
      Effect.flatMap((outcome) => send(ctx, { outcome })),
      Effect.andThen(control.type === "command" ? Effect.sleep(TURN_BEGINS) : Effect.void),
    )

  const byPerson = (e: { readonly source: string; readonly text: string }) =>
    e.source === "extension"
      ? Effect.map(Ref.getAndSet(commanded, undefined), (text) => text === e.text)
      : Effect.succeed(true)

  yield* pi.handle("model_select", (_e, ctx) => report(ctx))
  yield* pi.handle("thinking_level_select", (_e, ctx) => report(ctx))
  yield* pi.handle("session_compact", (_e, ctx) => report(ctx))
  yield* pi.handle("agent_settled", (_e, ctx) => report(ctx))

  return { report, ordered, byPerson }
})

type Chatting = Effect.Success<ReturnType<typeof chatting>>

const session = (
  sessionId: string,
  processId: Ref.Ref<string | undefined>,
  interrupts: Interruption,
  chat: Chatting,
): Role =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const pi = yield* Pi
      const layout = yield* Layout
      const root = yield* Ref.make(false)
      const reply = yield* Ref.make({ text: "", error: "" })
      const { initialPending, bound } = interrupts

      const prompt = (headers: Effect.Success<ReturnType<typeof piHeaders>>, event: string) =>
        hookCall(layout.socket, headers, (client) =>
          client["server.hook"]["hook.prompt"]({ params: { harness: "pi" }, payload: event }),
        )

      yield* pi.handle("session_start", (_e, ctx) => Ref.set(root, ctx.mode === "tui"))
      yield* pi.handle("agent_end", (e) => Ref.set(reply, lastReply(e.messages)))
      yield* pi.handle("message_start", (e, ctx) =>
        Effect.gen(function* () {
          yield* interrupts.settle(ctx)
          const message = e.message

          if (message.role !== "custom" || message.customType !== "vibest") return
          const details = decodeVibestDetails(message.details)

          if (Option.isNone(details)) return
          yield* interrupts.initial
          yield* Ref.set(interrupts.launchOpen, false)
          yield* Ref.set(initialPending, undefined)
          yield* Ref.set(bound, undefined)
          const headers = yield* piHeaders(sessionId, ctx, yield* Ref.get(processId))
          const exit = yield* prompt(headers, encodeJson({ type: "accepted", messageIds: details.value.ids }))
          const accepted = Exit.isSuccess(exit) ? decodeAccepted(exit.value) : Option.none()

          if (Option.isSome(accepted)) yield* Ref.set(bound, accepted.value.executionId)
          yield* interrupts.settle(ctx)
        }),
      )
      yield* pi.handle("input", (e, ctx) =>
        Effect.gen(function* () {
          if (e.text.trim() === "" || !(yield* chat.byPerson(e))) return
          const initial = yield* interrupts.initial
          const headers = yield* piHeaders(sessionId, ctx, yield* Ref.get(processId))

          if (initial !== undefined) {
            const event = encodeJson({ type: "accepted", executionId: initial })
            yield* prompt(headers, event)

            return
          }

          yield* Ref.set(bound, undefined)
          const event = encodeJson({ type: "input", text: e.text })
          const exit = yield* prompt(headers, event)
          yield* interrupts.reported(exit)
          const accepted = Exit.isSuccess(exit) ? decodeAccepted(exit.value) : Option.none()

          if (Option.isSome(accepted)) yield* Ref.set(bound, accepted.value.executionId)

          yield* interrupts.settle(ctx)
        }),
      )
      yield* pi.handle("agent_settled", (e, ctx) =>
        Effect.gen(function* () {
          if (!(yield* Ref.get(root)) || !ctx.isIdle()) return
          const { text, error } = yield* Ref.get(reply)
          yield* Ref.set(initialPending, undefined)
          yield* interrupts.ended
          const executionId = yield* Ref.getAndSet(bound, undefined)
          const headers = yield* piHeaders(sessionId, ctx, yield* Ref.get(processId))

          const event = encodeJson({
            type: "execution.end",
            reply: text,
            ...(e.aborted ? { interrupted: true } : error !== "" && { failure: error }),
            ...(executionId !== undefined && { executionId }),
          })

          yield* hookReport(layout.socket, headers, (client) =>
            client["server.hook"]["hook.executionEnd"]({ params: { harness: "pi" }, payload: event }),
          )
        }),
      )
    }),
  )

const partsOf = (message: AgentMessage): Transcript.Live["parts"] =>
  message.role === "assistant"
    ? message.content.flatMap((part): Transcript.Live["parts"] => {
        if (part.type === "text") return [{ type: "text", text: part.text }]

        return part.type === "thinking" ? [{ type: "reasoning", text: part.thinking }] : []
      })
    : []

const writing = (sessionId: string): Role =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const pi = yield* Pi
      const layout = yield* Layout
      const run = yield* FiberSet.makeRuntimePromise<ClientServices>()

      const live = liveText(
        (written) =>
          run(
            Effect.gen(function* () {
              const headers = yield* claimHeaders(Claim.session({ sessionId, harness: "pi", pluginVersion: VERSION }))

              return yield* Effect.flatten(
                hookCall(layout.socket, headers, (client) =>
                  client["server.hook"]["hook.live"]({ params: { harness: "pi" }, payload: written }),
                ),
              )
            }),
          ),
        (ms, wake) => void setTimeout(wake, ms),
      )

      yield* pi.handle("message_update", (e, ctx) =>
        Effect.sync(() => (ctx.mode === "tui" ? live.write(partsOf(e.message)) : undefined)),
      )
      yield* pi.handle("tool_execution_start", () => Effect.sync(live.clear))
      yield* pi.handle("turn_end", () => Effect.sync(live.clear))
      yield* pi.handle("agent_settled", () => Effect.sync(live.clear))
    }),
  )

const reportSession = Effect.fn("reportSession")(function* (sessionId: string) {
  const pi = yield* Pi
  const layout = yield* Layout
  const scope = yield* Effect.scope
  const reported = yield* Ref.make("")

  const send = (ctx: ExtensionContext) =>
    Effect.gen(function* () {
      const harnessSessionId = ctx.sessionManager.getSessionId()

      if (ctx.mode !== "tui" || (yield* Ref.get(reported)) === harnessSessionId) return
      const headers = yield* piHeaders(sessionId, ctx)
      yield* withHeaders(
        connect(layout.socket).pipe(
          Effect.flatMap((client) =>
            client["server.hook"]["hook.ready"]({
              params: { harness: "pi" },
              payload: { harnessSessionId },
            }),
          ),
        ),
        headers,
      ).pipe(
        Effect.timeout("1 second"),
        Effect.andThen(Ref.set(reported, harnessSessionId)),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.sync(() =>
                ctx.ui.notify(
                  `vibest: the root session's conversation may not have been saved: ${Cause.pretty(cause)}`,
                  "warning",
                ),
              ),
        ),
        Effect.forkIn(scope),
      )
    })

  yield* pi.handle("session_start", (event, ctx) =>
    event.reason === "new" || event.reason === "resume" || event.reason === "fork" ? send(ctx) : Effect.void,
  )
  yield* pi.handle("agent_end", (_event, ctx) => send(ctx))
})

const trustWorktrees = Effect.fn("trustWorktrees")(function* (sessionId: string) {
  const pi = yield* Pi
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const pathService = yield* Path.Path
  const userHome = yield* Config.String("HOME").pipe(Effect.orElseSucceed(() => path.dirname(layout.home)))

  const real = (directory: string) => fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory))

  const projectDirectory = Effect.gen(function* () {
    const headers = yield* claimHeaders(Claim.session({ sessionId, harness: "pi", pluginVersion: VERSION }))
    const client = yield* connect(layout.socket)
    const page = yield* withHeaders(client["server.project"]["project.list"]({ query: {} }), headers)

    return page.data[0]?.directory
  }).pipe(
    Effect.timeout("1 second"),
    Effect.orElseSucceed(() => undefined),
  )

  const managed = (cwd: string) =>
    Effect.gen(function* () {
      const directory = yield* fs.readFileString(layout.config).pipe(
        Effect.map((text) => ConfigFile.diagnose(ConfigFile.parse(text)).worktree?.directory),
        Effect.orElseSucceed(() => undefined),
      )

      const project =
        directory !== undefined && ConfigWorktree.isRelative(pathService, directory)
          ? yield* projectDirectory
          : undefined

      return yield* ConfigWorktree.owned(
        pathService,
        real,
        { directory, worktrees: layout.worktrees, userHome, project },
        cwd,
      )
    })

  yield* pi.handle("project_trust", (e) =>
    Effect.map(managed(e.cwd), (yes) => ({ trusted: yes ? ("yes" as const) : ("undecided" as const) })),
  )
})

const terminal = (sessionId: string): Role =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const pi = yield* Pi
      yield* trustWorktrees(sessionId)
      yield* pi.handle("resources_discover", () => Effect.succeed({ skillPaths: [skillsDir] }))
      yield* reportSession(sessionId)
    }),
  )

interface Dialog {
  readonly title: string
  readonly message?: string
  readonly options: ReadonlyArray<string>
}

const asking = (sessionId: string, processId: Ref.Ref<string | undefined>): Role =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const pi = yield* Pi
      const scope = yield* Effect.scope
      const run = yield* FiberSet.makeRuntimePromise<ClientServices>()
      const plain = util.stripVTControlCharacters

      const answered = (ctx: ExtensionContext, { title, message, options }: Dialog) =>
        Effect.gen(function* () {
          const who = claimOf(sessionId, ctx, yield* Ref.get(processId))

          const payload = encodeJson({
            title: plain(title),
            ...(message !== undefined && { message: plain(message) }),
            options: options.map(plain),
          })

          const answer = yield* withVibest(who, (client) =>
            client["server.hook"]["hook.request"]({ params: { harness: "pi" }, payload }),
          )

          return yield* Option.match(decodeAnswer(answer), {
            onNone: () => Effect.never,
            onSome: ({ chosen }) => Effect.succeed(chosen ?? undefined),
          })
        }).pipe(
          Effect.retry({
            while: (e) =>
              Predicate.isTagged(e, "ServerUnavailable") ||
              Predicate.isTagged(e, "ServerStopping") ||
              Predicate.isTagged(e, "HttpClientError"),
            schedule: Schedule.spaced("1 second"),
          }),
          Effect.catch(() => Effect.never),
        )

      const firstOf = <A>(
        opts: ExtensionUIDialogOptions | undefined,
        shown: (opts: ExtensionUIDialogOptions) => Promise<A>,
        outside: Effect.Effect<A, never, ClientServices>,
      ) =>
        run(
          Effect.raceFirst(
            Effect.promise((signal) =>
              shown({ ...opts, signal: opts?.signal ? AbortSignal.any([opts.signal, signal]) : signal }),
            ),
            outside,
          ),
        )

      yield* pi.handle("session_start", (_e, ctx) => {
        if (ctx.mode !== "tui") return Effect.void
        const ui = ctx.ui
        const { select, confirm, input } = ui

        const both: Pick<typeof ui, "select" | "confirm" | "input"> = {
          select: (title, options, opts) =>
            firstOf(
              opts,
              (own) => select(title, options, own),
              Effect.map(answered(ctx, { title, options }), (chosen) =>
                options.find((option) => plain(option) === chosen),
              ),
            ),
          confirm: (title, message, opts) =>
            firstOf(
              opts,
              (own) => confirm(title, message, own),
              Effect.map(answered(ctx, { title, message, options: ["Yes", "No"] }), (chosen) => chosen === "Yes"),
            ),
          input: (title, placeholder, opts) =>
            firstOf(opts, (own) => input(title, placeholder, own), answered(ctx, { title, options: [] })),
        }

        return Effect.acquireRelease(
          Effect.sync(() => void Object.assign(ui, both)),
          () => Effect.sync(() => void Object.assign(ui, { select, confirm, input })),
        ).pipe(Scope.provide(scope))
      })
    }),
  )

const inbox = (
  sessionId: string,
  processId: Ref.Ref<string | undefined>,
  interrupts: Interruption,
  chat: Chatting,
): Role =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const pi = yield* Pi
      const started = yield* Deferred.make<ExtensionContext>()
      yield* pi.handle("session_start", (_e, ctx) =>
        ctx.mode === "tui" ? Deferred.succeed(started, ctx).pipe(Effect.asVoid) : Effect.void,
      )

      const identity = (ctx: ExtensionContext) =>
        Effect.map(Ref.get(processId), (current) => claimOf(sessionId, ctx, current))

      const takeNext = (ctx: ExtensionContext) =>
        Effect.gen(function* () {
          const turn = !ctx.isIdle()

          const taken = yield* withVibest(yield* identity(ctx), (client) =>
            client["server.inbox"]["inbox.take"]({ payload: turn ? { turn } : {} }),
          )

          if (taken === undefined) return
          yield* pi.sendMessage(vibestMessageOf(taken), turn ? { deliverAs: "steer" } : { triggerTurn: true })
        }).pipe(Effect.ignore)

      yield* pi.handle("agent_settled", (_e, ctx) => takeNext(ctx))

      const subscribe = (ctx: ExtensionContext) =>
        Effect.flatMap(identity(ctx), (who) =>
          withVibest(who, (client) =>
            client["server.inbox"]["inbox.subscribe"]().pipe(
              Effect.tap(() => chat.report(ctx)),
              Effect.flatMap((stream) =>
                Stream.runForEach(stream, (signal) => {
                  switch (signal.type) {
                    case "interrupt":
                      return interrupts.interrupt(signal.executionId, ctx)
                    case "wake":
                      return Effect.andThen(
                        Effect.forEach(signal.controls ?? [], (order) => chat.ordered(order, ctx), { discard: true }),
                        takeNext(ctx),
                      )
                  }
                }),
              ),
              Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.failCause(cause))),
            ),
          ),
        ).pipe(
          Effect.retry({
            while: (e) => Predicate.isTagged(e, "HttpClientError") || Predicate.isTagged(e, "ServerUnavailable"),
            schedule: Schedule.spaced("2 seconds"),
          }),
          Effect.repeat(Schedule.spaced("2 seconds")),
        )

      yield* Deferred.await(started).pipe(
        Effect.tap(() => Deferred.await(interrupts.launched)),
        Effect.flatMap((ctx) =>
          subscribe(ctx).pipe(
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.void
                : Effect.sync(() => ctx.ui.notify(`vibest: inbox subscription ended: ${Cause.pretty(cause)}`, "error")),
            ),
          ),
        ),
        Effect.forkScoped,
      )
    }),
  )

const ready = (sessionId: string, processId: Ref.Ref<string | undefined>, interrupts: Interruption): Role =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const pi = yield* Pi
      const scope = yield* Effect.scope
      yield* pi.handle("session_start", (_e, ctx) =>
        ctx.mode !== "tui"
          ? interrupts.launch(undefined)
          : Ref.get(processId).pipe(
              Effect.flatMap((current) =>
                withVibest(
                  Claim.session({
                    sessionId,
                    harness: "pi",
                    pluginVersion: VERSION,
                    ...(current !== undefined && { process: current }),
                  }),
                  (client) =>
                    client["server.hook"]["hook.ready"]({ params: { harness: "pi" }, payload: { pid: process.pid } }),
                ),
              ),
              Effect.tap((answer) =>
                answer.processId === undefined ? Effect.void : Ref.set(processId, String(answer.processId)),
              ),
              Effect.timeout("2 seconds"),
              Effect.tap((answer) => interrupts.launch(answer.executionId)),
              Effect.tapError(() => interrupts.launch(undefined)),
              Effect.retry({
                while: (e) =>
                  Predicate.isTagged(e, "ServerUnavailable") ||
                  Predicate.isTagged(e, "HttpClientError") ||
                  Predicate.isTagged(e, "TimeoutError"),
                schedule: Schedule.spaced("1 second"),
              }),
              Effect.ignore,
              Effect.forkIn(scope),
              Effect.asVoid,
            ),
      )
    }),
  )

export const extension = Layer.unwrap(
  Effect.gen(function* () {
    const sessionId = Option.getOrUndefined(yield* Config.option(Config.String("VIBEST_SESSION_ID")))

    if (!sessionId) return Layer.empty
    const processId = yield* Ref.make(Option.getOrUndefined(yield* Config.option(Config.String("VIBEST_PROCESS_ID"))))
    const chat = yield* chatting(sessionId, processId)
    const interrupts = yield* interruption
    const guard: Role = Layer.merge(Layer.effectDiscard(guarded(sessionId)), ready(sessionId, processId, interrupts))

    return terminal(sessionId).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          writing(sessionId),
          session(sessionId, processId, interrupts, chat),
          inbox(sessionId, processId, interrupts, chat),
          asking(sessionId, processId),
        ).pipe(Layer.provideMerge(guard)),
      ),
    )
  }),
)

const vibestCommand = Layer.effect(
  VibestCommand,
  Config.String("VIBEST_CLI_PATH").pipe(
    Config.map((cli) => [cli]),
    Config.withDefault(["vibest"]),
  ),
)

export const services = Layer.mergeAll(
  Layout.layer,
  NodeFileSystem.layer,
  Layer.succeed(SocketConnector.Service, (endpoint) => NodeSocket.makeNet({ path: endpoint })),
  Layer.succeed(HttpConnector.Service, nodeUnixHttpClient),
  vibestCommand,
).pipe(Layer.provideMerge(NodePath.layer))

export const vibestMessage = (message: { readonly details?: unknown }) => {
  const details = message.details

  if (!Predicate.isObjectOrArray(details) || !Predicate.hasProperty(details, "detail")) return undefined
  const detail = decodeDetail(details.detail)

  return Option.isNone(detail) ? undefined : new Text(deliveryText(detail.value))
}

export default (api: ExtensionAPI) => {
  api.registerMessageRenderer("vibest", vibestMessage)

  return Pi.runMain(api, extension.pipe(Layer.provide(services)))
}
