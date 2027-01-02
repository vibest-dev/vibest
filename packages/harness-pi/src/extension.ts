import path from "node:path"
import url from "node:url"
import util from "node:util"

import type {
  AgentEndEvent,
  ExtensionAPI,
  ExtensionContext,
  ExtensionUIDialogOptions,
  ToolCallEvent,
} from "@earendil-works/pi-coding-agent"
import * as NodeFileSystem from "@effect/platform-node-shared/NodeFileSystem"
import * as NodePath from "@effect/platform-node-shared/NodePath"
import * as NodeSocket from "@effect/platform-node-shared/NodeSocket"
import {
  Claim,
  claimHeaders,
  clientLayer,
  type ClientServices,
  connect,
  decodeAccepted,
  decodeDeliveredIds,
  encodeJson,
  harnessHooks,
  stateReports,
  subscribeInbox,
  withVibest,
  withHeaders,
} from "@vibest/client/client"
import { nodeUnixHttpClient } from "@vibest/client/unix-http.node"
import { Config as ConfigFile } from "@vibest/schema/config"
import { ConfigWorktree } from "@vibest/schema/config/worktree"
import { messageOf } from "@vibest/schema/error"
import type { Facts, Report } from "@vibest/schema/harness-state"
import type { Hook } from "@vibest/schema/hook"
import { Layout } from "@vibest/schema/layout"
import { Detail, type Rewind, Taken } from "@vibest/schema/session"
import type { SessionModel } from "@vibest/schema/session-model"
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
} from "effect"

import { deliveryText } from "./delivery-text.ts"
import { Host, type HostFacts, Pi } from "./pi.ts"
import { VERSION } from "./version.ts"

export const skillsDir = path.join(path.dirname(url.fileURLToPath(import.meta.url)), "skills")

const decodeAnswer = Schema.decodeUnknownOption(Schema.Struct({ chosen: Schema.NullOr(Schema.String) }))

const vibestMessageOf = (taken: Taken) => ({
  customType: "vibest",
  content: taken.content,
  display: true,
  details: { ids: taken.messageIds, detail: taken.detail.map(({ sender, text }) => ({ sender, text })) },
})

const decodeDetail = Schema.decodeUnknownOption(Schema.Array(Detail))

const inputsOf = (toolName: string, input: ToolCallEvent["input"]) =>
  toolName === "edit" && Predicate.hasProperty(input, "paths") && Array.isArray(input.paths)
    ? input.paths.map((path) => ({ ...input, path }))
    : [input]

const guarded = (sessionId: string) =>
  Effect.gen(function* () {
    const pi = yield* Pi
    const { id: harness } = yield* Host
    const hooks = harnessHooks((yield* Layout).socket, harness)
    yield* pi.handle("tool_call", (e, ctx) =>
      Effect.gen(function* () {
        const headers = yield* claimHeaders(Claim.session({ sessionId, harness, pluginVersion: VERSION }))

        for (const input of inputsOf(e.toolName, e.input)) {
          const reason = yield* hooks.guard(headers, { tool_name: e.toolName, tool_input: input, cwd: ctx.cwd })

          if (reason !== undefined) return { block: true, reason }
        }

        return undefined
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

const claimOf = (harness: string, sessionId: string, ctx: ExtensionContext, current?: string) =>
  Claim.session({
    sessionId,
    harness,
    harnessSessionId: ctx.sessionManager.getSessionId(),
    pluginVersion: VERSION,
    ...(current !== undefined && { process: current }),
  })

const sessionHeaders = (harness: string, sessionId: string, ctx: ExtensionContext, current?: string) =>
  claimHeaders(claimOf(harness, sessionId, ctx, current))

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

const COMPACT = { name: "compact", description: "Compact the conversation", terminal: false }

const turnReports = Effect.fn("turnReports")(function* (
  sessionId: string,
  processId: Ref.Ref<string | undefined>,
  interrupts: Interruption,
) {
  const { id: harness } = yield* Host
  const hooks = harnessHooks((yield* Layout).socket, harness)
  const { bound, initialPending, launchOpen } = interrupts
  const ordered = yield* Ref.make<ReadonlyArray<number>>([])
  const steered = yield* Ref.make<ReadonlyArray<number>>([])

  const headersOf = (ctx: ExtensionContext) =>
    Effect.flatMap(Ref.get(processId), (current) => sessionHeaders(harness, sessionId, ctx, current))

  const prompt = (ctx: ExtensionContext, event: Schema.Json) =>
    Effect.flatMap(headersOf(ctx), (headers) => hooks.prompt(headers, event))

  const opens = (exit: Exit.Exit<unknown, unknown>, ctx: ExtensionContext) =>
    Effect.gen(function* () {
      const accepted = Exit.isSuccess(exit) ? decodeAccepted(exit.value) : Option.none()

      if (Option.isSome(accepted)) yield* Ref.set(bound, accepted.value.executionId)
      yield* interrupts.settle(ctx)
    })

  const accept = (ctx: ExtensionContext, messageIds: ReadonlyArray<number>) =>
    Effect.gen(function* () {
      yield* interrupts.initial
      yield* Ref.set(launchOpen, false)
      yield* Ref.set(initialPending, undefined)
      yield* Ref.set(bound, undefined)
      yield* Ref.update(steered, (ids) => ids.filter((id) => !messageIds.includes(id)))
      yield* opens(yield* prompt(ctx, { type: "accepted", messageIds }), ctx)
    })

  const returnSteers = (ctx: ExtensionContext) =>
    Effect.gen(function* () {
      const messageIds = yield* Ref.getAndSet(steered, [])

      if (messageIds.length > 0) yield* prompt(ctx, { type: "accepted", messageIds, refused: true, draft: true })
    })

  const end = (ctx: ExtensionContext, event: Schema.JsonObject) =>
    Effect.gen(function* () {
      yield* Ref.set(initialPending, undefined)
      yield* interrupts.ended
      const executionId = yield* Ref.getAndSet(bound, undefined)
      yield* hooks.executionEnd(yield* headersOf(ctx), event, executionId)
    })

  return { ordered, steered, headersOf, prompt, opens, accept, returnSteers, end }
})

const REWIND = "vibest-rewind"

type TurnReports = Effect.Success<ReturnType<typeof turnReports>>

const isPlaceholderModel = (model: NonNullable<ExtensionContext["model"]>) =>
  model.provider === "unknown" && model.id === "unknown" && model.api === "unknown"

type Turn = SessionModel.ContextUsage["turn"]

const turnOf = (messages: AgentEndEvent["messages"]): Turn => {
  const used = messages.flatMap((message) => (message.role === "assistant" && message.usage ? [message.usage] : []))
  const sum = (of: (usage: (typeof used)[number]) => number) => used.reduce((total, usage) => total + of(usage), 0)
  const written = sum((usage) => usage.output)
  const cached = sum((usage) => usage.cacheRead)
  const cost = sum((usage) => usage.cost.total)

  return written + cached === 0 ? undefined : { written, cached, ...(cost > 0 && { cost }) }
}

const chatting = Effect.fn("chatting")(function* (turns: TurnReports) {
  const pi = yield* Pi
  const layout = yield* Layout
  const host = yield* Host
  const state = yield* stateReports(layout.socket, host.id)
  let ran: AgentEndEvent["messages"] = []
  let turn: Turn

  const factsOf = (ctx: ExtensionContext) =>
    Effect.gen(function* () {
      const model = ctx.model !== undefined && !isPlaceholderModel(ctx.model) ? ctx.model : undefined
      const usage = ctx.getContextUsage()
      const commands = yield* pi.commands
      const thinkingLevel = ctx.thinkingLevel ?? (yield* pi.thinkingLevel) ?? null

      const measured = usage?.tokens ?? null

      const facts: Facts = {
        ...(model !== undefined && {
          model: {
            providerId: model.provider,
            id: model.id,
            variant: model.reasoning === true ? thinkingLevel : null,
          },
        }),
        usage:
          usage === undefined || measured === null
            ? null
            : { window: { measured, limit: usage.contextWindow }, ...(turn !== undefined && { turn }) },
        commands: [
          COMPACT,
          ...commands
            .filter(({ name }) => name !== REWIND)
            .map(({ name, description, source }) => ({
              name,
              description: description ?? "",
              terminal: source === "extension" || host.commandsRunInTerminal,
            })),
          ...host.terminalCommands.map((name) => ({ name, description: "", terminal: true })),
        ],
      }

      return facts
    }).pipe(Effect.catchCause(() => Effect.succeed<Facts>({})))

  const report = (ctx: ExtensionContext, answered?: Pick<Report, "switched" | "rewound">) =>
    ctx.mode === "tui" ? state.report(factsOf(ctx), turns.headersOf(ctx), answered) : Effect.void

  const connected = (ctx: ExtensionContext) => Effect.andThen(state.renew, report(ctx))

  const compact = (ctx: ExtensionContext, instructions: string) =>
    Effect.callback<void, Error>((resume) =>
      ctx.compact({
        ...(instructions !== "" && { customInstructions: instructions }),
        onComplete: () => resume(Effect.void),
        onError: (error) => resume(Effect.fail(error)),
      }),
    )

  const changeModel = ({ model: choice, variant }: SessionModel.Switch, ctx: ExtensionContext) =>
    Effect.gen(function* () {
      const model = choice === null ? ctx.model : ctx.modelRegistry.find(choice.providerId ?? "", choice.id)

      if (model === undefined) return yield* Effect.fail(`${host.name} has no model ${choice?.id ?? ""}`)

      if (choice !== null && !(yield* pi.setModel(model)))
        return yield* Effect.fail(`${host.name} is not signed in to ${model.provider}`)

      if (variant === null) return
      const before = yield* pi.thinkingLevel
      yield* pi.setThinkingLevel(variant)

      if ((yield* pi.thinkingLevel) === variant) return
      yield* pi.setThinkingLevel(before)

      return yield* Effect.fail(`${model.id} has no effort ${variant}`)
    })

  const switchModel = (order: SessionModel.Switch, ctx: ExtensionContext) =>
    changeModel(order, ctx).pipe(
      Effect.matchCause({ onSuccess: () => null, onFailure: (cause) => messageOf(Cause.squash(cause)) }),
      Effect.flatMap((failure) => report(ctx, { switched: { switchId: order.switchId, failure } })),
    )

  const command = (
    { messageIds }: Pick<Taken, "messageIds">,
    { name, text }: NonNullable<Taken["command"]>,
    ctx: ExtensionContext,
  ) =>
    Effect.gen(function* () {
      if (name !== COMPACT.name) {
        yield* Ref.set(turns.ordered, messageIds)

        return yield* pi.sendUserMessage(`/${name} ${text}`.trim(), {
          expandPromptTemplates: true,
          deliverAs: "followUp",
        })
      }

      yield* turns.accept(ctx, messageIds)

      const failure = yield* compact(ctx, text).pipe(
        Effect.matchCause({ onSuccess: () => undefined, onFailure: (cause) => messageOf(Cause.squash(cause)) }),
      )

      yield* turns.end(ctx, { own: true, reply: "", ...(failure !== undefined && { failure }) })
    })

  const forget = () =>
    Effect.sync(() => {
      ran = []
      turn = undefined
    })

  yield* pi.handle("session_start", forget)
  yield* pi.handle("session_switch", forget)
  yield* pi.handle("agent_end", (e) => Effect.sync(() => void ran.push(...e.messages)))
  yield* pi.handle("agent_settled", () =>
    Effect.sync(() => {
      turn = turnOf(ran)
      ran = []
    }),
  )

  const rewound = (ctx: ExtensionContext, rewindId: string, failure: string | null) =>
    report(ctx, { rewound: { rewindId, failure } })

  if (host.id === "pi")
    yield* pi.registerCommand(REWIND, "Go back to before a message, for vibest", (args, ctx) =>
      Effect.gen(function* () {
        const [rewindId = "", anchor = ""] = args.split(" ")
        const before = ctx.sessionManager.getEntry(anchor)?.parentId

        if (!before) return yield* rewound(ctx, rewindId, "Pi cannot go back to before this message")

        const typed = ctx.ui.getEditorText()

        const failure = yield* Effect.tryPromise(() => ctx.navigateTree(anchor)).pipe(
          Effect.tap(() => Effect.sync(() => ctx.ui.setEditorText(typed))),
          Effect.match({
            onSuccess: ({ cancelled }) =>
              cancelled || ctx.sessionManager.getLeafId() !== before
                ? "Pi did not go back to before this message"
                : null,
            onFailure: (error) => messageOf(error.cause),
          }),
        )

        yield* rewound(ctx, rewindId, failure)
      }),
    )

  const rewind = ({ rewindId, anchor }: Rewind) =>
    pi.sendUserMessage(`/${REWIND} ${rewindId} ${anchor}`, { expandPromptTemplates: true })

  yield* pi.handle("model_select", (_e, ctx) => report(ctx))
  yield* pi.handle("thinking_level_select", (_e, ctx) => report(ctx))
  yield* pi.handle("session_compact", (_e, ctx) => report(ctx))
  yield* pi.handle("agent_settled", (_e, ctx) => report(ctx))

  return { connected, switchModel, rewind, command }
})

type Chatting = Effect.Success<ReturnType<typeof chatting>>

const session = (interrupts: Interruption, turns: TurnReports): Role =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const pi = yield* Pi
      const { terminalCommands, turnStartsAtMessage } = yield* Host
      const root = yield* Ref.make(false)
      const reply = yield* Ref.make({ text: "", error: "" })

      yield* pi.handle("session_start", (_e, ctx) => Ref.set(root, ctx.mode === "tui"))

      const compaction = (running: boolean, ctx: ExtensionContext) =>
        Effect.gen(function* () {
          if (yield* Ref.get(root)) yield* turns.prompt(ctx, { type: "compaction", running })
        })

      yield* pi.handle("session_before_compact", (_e, ctx) => compaction(true, ctx))
      yield* pi.handle("session_compact", (_e, ctx) => compaction(false, ctx))
      yield* pi.handle("session_compact_failed", (_e, ctx) => compaction(false, ctx))
      yield* pi.handle("plan_review_requested", (e) => pi.appendEntry("vibest-plan", { plan: e.planContent }))
      yield* pi.handle("agent_end", (e) => Ref.set(reply, lastReply(e.messages)))

      const typed = (text: string, ctx: ExtensionContext) =>
        Effect.gen(function* () {
          yield* Ref.set(interrupts.bound, undefined)
          const exit = yield* turns.prompt(ctx, { type: "input", text })
          yield* interrupts.reported(exit)
          yield* turns.opens(exit, ctx)
        })

      yield* pi.handle("message_start", (e, ctx) =>
        Effect.gen(function* () {
          yield* interrupts.settle(ctx)
          const message = e.message

          const admitted =
            message.role === "user" ||
            (turnStartsAtMessage && message.role === "custom" && message.customType === "skill-prompt")

          if (admitted && !("attribution" in message && message.attribution === "agent")) {
            const messageIds = yield* Ref.getAndSet(turns.ordered, [])

            if (messageIds.length > 0) return yield* turns.accept(ctx, messageIds)
            const initial = yield* interrupts.initial

            if (initial !== undefined) return yield* turns.prompt(ctx, { type: "accepted", executionId: initial })

            return turnStartsAtMessage ? yield* typed(textOf(message.content), ctx) : undefined
          }

          if (message.role !== "custom" || message.customType !== "vibest") return
          const details = decodeDeliveredIds(message.details)

          if (Option.isSome(details)) yield* turns.accept(ctx, details.value.ids)
        }),
      )
      yield* pi.handle("input", (e, ctx) =>
        Effect.gen(function* () {
          if (turnStartsAtMessage || e.text.trim() === "" || e.source === "extension") return

          if (e.text.startsWith("/") && terminalCommands.includes(e.text.slice(1).split(" ", 1)[0] ?? "")) return
          yield* Ref.set(turns.ordered, [])
          const initial = yield* interrupts.initial

          if (initial !== undefined) {
            yield* turns.prompt(ctx, { type: "accepted", executionId: initial })

            return
          }

          yield* typed(e.text, ctx)
        }),
      )
      yield* pi.handle("agent_settled", (e, ctx) =>
        Effect.gen(function* () {
          if (!(yield* Ref.get(root)) || !ctx.isIdle()) return
          const { text, error } = yield* Ref.get(reply)

          yield* turns.end(ctx, {
            reply: text,
            ...(e.aborted ? { interrupted: true } : error !== "" && { failure: error }),
          })

          if (e.aborted) yield* turns.returnSteers(ctx)
        }),
      )
    }),
  )

const textOf = (content: string | ReadonlyArray<{ readonly type: string; readonly text?: string }>) =>
  Predicate.isString(content) ? content : content.flatMap((part) => part.text ?? []).join("\n")

const partsOf = (message: AgentMessage): Hook.LiveInput["parts"] =>
  message.role === "assistant"
    ? message.content.flatMap((part): Hook.LiveInput["parts"] => {
        if (part.type === "text") return [{ type: "text", text: part.text }]

        return part.type === "thinking" ? [{ type: "reasoning", text: "" }] : []
      })
    : []

const writing = (sessionId: string): Role =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const pi = yield* Pi
      const { id: harness } = yield* Host
      const hooks = harnessHooks((yield* Layout).socket, harness)
      const run = yield* FiberSet.makeRuntimePromise<ClientServices>()

      const live = hooks.live(claimHeaders(Claim.session({ sessionId, harness, pluginVersion: VERSION })), run)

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
  const { id: harness } = yield* Host
  const scope = yield* Effect.scope
  const reported = yield* Ref.make("")

  const send = (ctx: ExtensionContext) =>
    Effect.gen(function* () {
      const harnessSessionId = ctx.sessionManager.getSessionId()

      if (ctx.mode !== "tui" || (yield* Ref.get(reported)) === harnessSessionId) return
      const headers = yield* sessionHeaders(harness, sessionId, ctx)
      yield* withHeaders(
        connect(layout.socket).pipe(
          Effect.flatMap((client) =>
            client["server.hook"]["hook.ready"]({
              params: { harness },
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
  yield* pi.handle("session_switch", (_event, ctx) => send(ctx))
  yield* pi.handle("agent_end", (_event, ctx) => send(ctx))
})

const trustWorktrees = Effect.fn("trustWorktrees")(function* (sessionId: string) {
  const pi = yield* Pi
  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const { id: harness } = yield* Host
  const pathService = yield* Path.Path
  const userHome = yield* Config.String("HOME").pipe(Effect.orElseSucceed(() => path.dirname(layout.home)))

  const real = (directory: string) => fs.realPath(directory).pipe(Effect.orElseSucceed(() => directory))

  const projectDirectory = Effect.gen(function* () {
    const headers = yield* claimHeaders(Claim.session({ sessionId, harness, pluginVersion: VERSION }))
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

const labelOf = (option: string | { readonly label: string }) => (Predicate.isString(option) ? option : option.label)

interface Dialog {
  readonly title: string
  readonly message?: string
  readonly options: ReadonlyArray<string>
}

const asking = (sessionId: string, processId: Ref.Ref<string | undefined>): Role =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const pi = yield* Pi
      const { id: harness, plainQuestions } = yield* Host
      const scope = yield* Effect.scope
      const run = yield* FiberSet.makeRuntimePromise<ClientServices>()
      const plain = util.stripVTControlCharacters

      const answered = (ctx: ExtensionContext, { title, message, options }: Dialog) =>
        Effect.gen(function* () {
          const who = claimOf(harness, sessionId, ctx, yield* Ref.get(processId))

          const payload = encodeJson({
            title: plain(title),
            ...(message !== undefined && { message: plain(message) }),
            options: options.map(plain),
          })

          const answer = yield* withVibest(who, (client) =>
            client["server.hook"]["hook.request"]({ params: { harness }, payload }),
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
        const ui: typeof ctx.ui = plainQuestions ? Object.getPrototypeOf(ctx.ui) : ctx.ui
        const { select, confirm, input } = ui
        const form = "formDialog" in ui ? ui.formDialog : undefined

        const both: Pick<typeof ui, "select" | "confirm" | "input"> = {
          select: (title, options, opts) =>
            firstOf(
              opts,
              (own) => select(title, options, own),
              Effect.map(answered(ctx, { title, options: options.map(labelOf) }), (chosen) =>
                options.map(labelOf).find((option) => plain(option) === chosen),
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
          Effect.sync(() => void Object.assign(ui, both, plainQuestions && { formDialog: undefined })),
          () =>
            Effect.sync(
              () => void Object.assign(ui, { select, confirm, input }, plainQuestions && { formDialog: form }),
            ),
        ).pipe(Scope.provide(scope))
      })
    }),
  )

const inbox = (
  sessionId: string,
  processId: Ref.Ref<string | undefined>,
  interrupts: Interruption,
  turns: TurnReports,
  chat: Chatting,
): Role =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const pi = yield* Pi
      const { id: harness } = yield* Host
      const scope = yield* Effect.scope
      const started = yield* Deferred.make<ExtensionContext>()
      yield* pi.handle("session_start", (_e, ctx) =>
        ctx.mode === "tui" ? Deferred.succeed(started, ctx).pipe(Effect.asVoid) : Effect.void,
      )

      const identity = (ctx: ExtensionContext) =>
        Effect.map(Ref.get(processId), (current) => claimOf(harness, sessionId, ctx, current))

      const takeNext = (ctx: ExtensionContext) =>
        Effect.gen(function* () {
          const turn = !ctx.isIdle()

          const taken = yield* withVibest(yield* identity(ctx), (client) =>
            client["server.inbox"]["inbox.take"]({ payload: turn ? { turn } : {} }),
          )

          if (taken === undefined) return

          if (taken.command !== undefined)
            return yield* chat.command(taken, taken.command, ctx).pipe(Effect.forkIn(scope))

          if (turn) yield* Ref.update(turns.steered, (ids) => [...ids, ...taken.messageIds])
          yield* pi.sendMessage(vibestMessageOf(taken), turn ? { deliverAs: "steer" } : { triggerTurn: true })
        }).pipe(Effect.ignore)

      yield* pi.handle("agent_settled", (_e, ctx) => takeNext(ctx))

      const subscribe = (ctx: ExtensionContext) =>
        subscribeInbox(identity(ctx), {
          onConnected: chat.connected(ctx),
          onInterrupt: (executionId) => interrupts.interrupt(executionId, ctx),
          onWake: ({ switchModel, rewind }) =>
            Effect.andThen(
              rewind !== undefined
                ? chat.rewind(rewind)
                : switchModel === undefined
                  ? Effect.void
                  : chat.switchModel(switchModel, ctx),
              takeNext(ctx),
            ),
        }).pipe(
          Effect.catchCause((cause) => (Cause.hasInterruptsOnly(cause) ? Effect.void : Effect.failCause(cause))),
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
      const { id: harness } = yield* Host
      const scope = yield* Effect.scope
      yield* pi.handle("session_start", (_e, ctx) =>
        ctx.mode !== "tui"
          ? interrupts.launch(undefined)
          : Ref.get(processId).pipe(
              Effect.flatMap((current) =>
                withVibest(
                  Claim.session({
                    sessionId,
                    harness,
                    pluginVersion: VERSION,
                    ...(current !== undefined && { process: current }),
                  }),
                  (client) =>
                    client["server.hook"]["hook.ready"]({ params: { harness }, payload: { pid: process.pid } }),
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
    const interrupts = yield* interruption
    const turns = yield* turnReports(sessionId, processId, interrupts)
    const chat = yield* chatting(turns)
    const guard: Role = Layer.merge(Layer.effectDiscard(guarded(sessionId)), ready(sessionId, processId, interrupts))

    return terminal(sessionId).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          writing(sessionId),
          session(interrupts, turns),
          inbox(sessionId, processId, interrupts, turns, chat),
          asking(sessionId, processId),
        ).pipe(Layer.provideMerge(guard)),
      ),
    )
  }),
)

export const services = Layer.mergeAll(
  clientLayer((endpoint) => NodeSocket.makeNet({ path: endpoint }), nodeUnixHttpClient),
  NodeFileSystem.layer,
).pipe(Layer.provideMerge(NodePath.layer))

export const vibestMessage =
  <View>(draw: (text: string) => View) =>
  (message: { readonly details?: unknown }) => {
    const details = message.details

    if (!Predicate.isObjectOrArray(details) || !Predicate.hasProperty(details, "detail")) return undefined
    const detail = decodeDetail(details.detail)

    return Option.isNone(detail) ? undefined : draw(deliveryText(detail.value))
  }

export const start = (api: ExtensionAPI, host: HostFacts) =>
  Pi.runMain(api, extension.pipe(Layer.provide(services)), host)
