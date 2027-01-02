import type {
  AgentEndEvent,
  AgentSettledEvent,
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  InputEvent,
  InputEventResult,
  MessageStartEvent,
  MessageUpdateEvent,
  ModelSelectEvent,
  ProjectTrustContext,
  ProjectTrustEvent,
  ProjectTrustEventResult,
  ResourcesDiscoverEvent,
  ResourcesDiscoverResult,
  SessionBeforeCompactEvent,
  SessionCompactEvent,
  SessionCompactFailedEvent,
  SessionStartEvent,
  ThinkingLevelSelectEvent,
  ToolCallEvent,
  ToolCallEventResult,
  ToolExecutionStartEvent,
  TurnEndEvent,
} from "@earendil-works/pi-coding-agent"
import { Context, Effect, Exit, FiberSet, Layer, type Schema, Scope } from "effect"

export interface HostFacts {
  readonly id: "pi" | "omp"
  readonly name: string
  readonly terminalCommands: ReadonlyArray<string>
  readonly settlesOnAgentEnd: boolean
  readonly plainQuestions: boolean
  readonly turnStartsAtMessage: boolean
  readonly commandsRunInTerminal: boolean
}

export const PI: HostFacts = {
  id: "pi",
  name: "Pi",
  terminalCommands: [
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
  ],
  settlesOnAgentEnd: false,
  plainQuestions: false,
  turnStartsAtMessage: false,
  commandsRunInTerminal: false,
}

export const Host = Context.Reference<HostFacts>("@vibest/harness-pi/Host", { defaultValue: () => PI })

interface PlanReview {
  readonly type: "plan_review_requested"
  readonly planContent: string
}

interface SessionSwitch {
  readonly type: "session_switch"
}

declare module "@earendil-works/pi-coding-agent" {
  interface ExtensionAPI {
    on(event: "session_switch", handler: (event: SessionSwitch, ctx: ExtensionContext) => Promise<void>): () => void
    on(event: "plan_review_requested", handler: (event: PlanReview, ctx: ExtensionContext) => Promise<void>): () => void
    registerMessageRenderer(
      customType: string,
      renderer: (message: { readonly details?: unknown }) => string | undefined,
    ): void
  }
}

interface Events {
  readonly project_trust: {
    readonly event: ProjectTrustEvent
    readonly result: ProjectTrustEventResult
    readonly ctx: ProjectTrustContext
  }
  readonly session_start: { readonly event: SessionStartEvent; readonly result: void }
  readonly session_switch: { readonly event: SessionSwitch; readonly result: void }
  readonly plan_review_requested: { readonly event: PlanReview; readonly result: void }
  readonly resources_discover: {
    readonly event: ResourcesDiscoverEvent
    readonly result: ResourcesDiscoverResult | void
  }
  readonly input: { readonly event: InputEvent; readonly result: InputEventResult | void }
  readonly tool_call: { readonly event: ToolCallEvent; readonly result: ToolCallEventResult | undefined }
  readonly message_start: { readonly event: MessageStartEvent; readonly result: void }
  readonly message_update: { readonly event: MessageUpdateEvent; readonly result: void }
  readonly tool_execution_start: { readonly event: ToolExecutionStartEvent; readonly result: void }
  readonly turn_end: { readonly event: TurnEndEvent; readonly result: void }
  readonly agent_end: { readonly event: AgentEndEvent; readonly result: void }
  readonly agent_settled: { readonly event: AgentSettledEvent; readonly result: void }
  readonly model_select: { readonly event: ModelSelectEvent; readonly result: void }
  readonly thinking_level_select: { readonly event: ThinkingLevelSelectEvent; readonly result: void }
  readonly session_before_compact: { readonly event: SessionBeforeCompactEvent; readonly result: void }
  readonly session_compact: { readonly event: SessionCompactEvent; readonly result: void }
  readonly session_compact_failed: { readonly event: SessionCompactFailedEvent; readonly result: void }
}

type Ctx<K extends keyof Events> = Events[K] extends { readonly ctx: infer C } ? C : ExtensionContext

type Registrars = {
  readonly [K in keyof Events]: (
    handler: (e: Events[K]["event"], ctx: Ctx<K>) => Promise<Events[K]["result"]>,
  ) => () => void
}

const interrupted = (messages: AgentEndEvent["messages"]) => {
  const last = messages.findLast((message) => message.role === "assistant")

  return last?.stopReason === "aborted" && last.errorMessage !== "__omp.silent_abort__"
}

const registrars = (api: Pick<ExtensionAPI, "on">, host: HostFacts): Registrars => ({
  project_trust: (handler) => api.on("project_trust", handler),
  session_start: (handler) => api.on("session_start", handler),
  session_switch: (handler) => api.on("session_switch", handler),
  plan_review_requested: (handler) => api.on("plan_review_requested", handler),
  resources_discover: (handler) => api.on("resources_discover", handler),
  input: (handler) => api.on("input", handler),
  tool_call: (handler) => api.on("tool_call", handler),
  message_start: (handler) => api.on("message_start", handler),
  message_update: (handler) => api.on("message_update", handler),
  tool_execution_start: (handler) => api.on("tool_execution_start", handler),
  turn_end: (handler) => api.on("turn_end", handler),
  agent_end: (handler) => api.on("agent_end", handler),
  agent_settled: (handler) =>
    host.settlesOnAgentEnd
      ? api.on("agent_end", async (e, ctx) => {
          if ("willContinue" in e && e.willContinue === true) return

          await handler({ type: "agent_settled", aborted: interrupted(e.messages) }, ctx)
        })
      : api.on("agent_settled", handler),
  model_select: (handler) => api.on("model_select", handler),
  thinking_level_select: (handler) => api.on("thinking_level_select", handler),
  session_before_compact: (handler) => api.on("session_before_compact", handler),
  session_compact: (handler) => api.on("session_compact", handler),
  session_compact_failed: (handler) => api.on("session_compact_failed", handler),
})

export type PiApi = Pick<
  ExtensionAPI,
  | "on"
  | "appendEntry"
  | "registerCommand"
  | "sendMessage"
  | "sendUserMessage"
  | "setModel"
  | "getThinkingLevel"
  | "getCommands"
> & { setThinkingLevel(level: string): void }

export class Pi extends Context.Service<
  Pi,
  {
    readonly handle: <K extends keyof Events, E, R>(
      event: K,
      f: (event: Events[K]["event"], ctx: Ctx<K>) => Effect.Effect<Events[K]["result"], E, R>,
    ) => Effect.Effect<void, never, R | Scope.Scope>
    readonly appendEntry: (customType: string, data: Schema.JsonObject) => Effect.Effect<void>
    readonly registerCommand: <E, R>(
      name: string,
      description: string,
      run: (args: string, ctx: ExtensionCommandContext) => Effect.Effect<void, E, R>,
    ) => Effect.Effect<void, never, R | Scope.Scope>
    readonly sendMessage: (...args: Parameters<ExtensionAPI["sendMessage"]>) => Effect.Effect<void>
    readonly sendUserMessage: (...args: Parameters<ExtensionAPI["sendUserMessage"]>) => Effect.Effect<void>
    readonly setModel: (...args: Parameters<ExtensionAPI["setModel"]>) => Effect.Effect<boolean>
    readonly thinkingLevel: Effect.Effect<string>
    readonly setThinkingLevel: (level: string) => Effect.Effect<void>
    readonly commands: Effect.Effect<ReturnType<ExtensionAPI["getCommands"]>>
  }
>()("@vibest/harness-pi/Pi") {
  static readonly layer = (api: PiApi) =>
    Layer.effect(
      Pi,
      Effect.map(Effect.service(Host), (host) =>
        Pi.of({
          handle: <K extends keyof Events, E, R>(
            event: K,
            f: (event: Events[K]["event"], ctx: Ctx<K>) => Effect.Effect<Events[K]["result"], E, R>,
          ) =>
            Effect.gen(function* () {
              const run = yield* FiberSet.makeRuntimePromise<R>()

              const on = registrars(api, host)[event]

              yield* Effect.acquireRelease(
                Effect.sync(() => on((e, ctx) => run(f(e, ctx)))),
                (off) => Effect.sync(() => off?.()),
              )
            }),
          appendEntry: (customType, data) => Effect.sync(() => api.appendEntry(customType, data)),
          registerCommand: <E, R>(
            name: string,
            description: string,
            f: (args: string, ctx: ExtensionCommandContext) => Effect.Effect<void, E, R>,
          ) =>
            Effect.gen(function* () {
              const run = yield* FiberSet.makeRuntimePromise<R>()

              api.registerCommand(name, { description, handler: (args, ctx) => run(f(args, ctx)) })
            }),
          sendMessage: (...args) => Effect.sync(() => api.sendMessage(...args)),
          sendUserMessage: (...args) => Effect.sync(() => api.sendUserMessage(...args)),
          setModel: (...args) => Effect.promise(() => api.setModel(...args)),
          thinkingLevel: Effect.sync(() => api.getThinkingLevel()),
          setThinkingLevel: (level) => Effect.sync(() => api.setThinkingLevel(level)),
          commands: Effect.sync(() => api.getCommands()),
        }),
      ),
    )

  static readonly runMain = <E>(api: PiApi, extension: Layer.Layer<never, E, Pi>, host: HostFacts = PI) =>
    Effect.runPromise(
      Effect.gen(function* () {
        const scope = yield* Scope.make()
        api.on("session_shutdown", () => Effect.runPromise(Scope.close(scope, Exit.void)))
        yield* Layer.buildWithScope(extension, scope).pipe(Effect.provide(Pi.layer(api)))
      }).pipe(Effect.provideService(Host, host)),
    )
}
