import { services as bunServices } from "@vibest/cli/vibestd/platform.bun"
import { Automation, AutomationStore } from "@vibest/core/automation"
import { Bus } from "@vibest/core/bus"
import { CodeMode } from "@vibest/core/codemode"
import { Database } from "@vibest/core/database/database"
import { PlatformNode } from "@vibest/core/effect/platform"
import { testIdentity, testIdentityLayer } from "@vibest/core/fakes/db"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { inertSecret } from "@vibest/core/fakes/secret"
import { fakeRandom } from "@vibest/core/fakes/secure-random"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { Identity } from "@vibest/core/identity"
import { Mcp } from "@vibest/core/mcp"
import { ProjectStore } from "@vibest/core/project/store"
import { Secret } from "@vibest/core/secret/secret"
import { Session as CoreSession } from "@vibest/core/session"
import { Reconcile } from "@vibest/core/session/reconcile"
import { Transcript } from "@vibest/core/session/transcript"
import { Git } from "@vibest/core/worktree/git"
import type { CodeMode as CodeModeSchema } from "@vibest/schema/codemode"
import type { Actor } from "@vibest/schema/event"
import { Layout } from "@vibest/schema/layout"
import { Mcp as McpSchema } from "@vibest/schema/mcp"
import { Session, SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, Layer, Queue, Result, Stream } from "effect"

export const SESSION_ID = Session.Id.make("ses_000000000001SessionLeadAAA")
export const creator = { type: "session", environmentId: testIdentity.id, sessionId: SESSION_ID } as const
export const PROJECT_ID = "prj_000000000001ProjectAAAAAAA"
export const VAULT = "vault-value-7f3a9c2e5b1d"

export const sendTarget = (sessionId: string) =>
  ({ type: "send", sessionId: Session.Selector.make(sessionId) }) as const

interface FakeSentMessage {
  readonly id: string
  readonly message: string
  readonly request?: string | undefined
  readonly sender?: Actor | undefined
}

interface FakeRunCall {
  readonly sessionId: Session.Id
  readonly agent: string | undefined
  readonly root: string
  readonly prompt: string
  readonly request?: string | undefined
}

interface HarnessOptions {
  readonly executeCode?: (
    request: CodeModeSchema.ExecuteRequest,
    options?: CodeMode.ExecuteOptions,
  ) => Effect.Effect<CodeModeSchema.ExecutionResult>
  readonly eventTypes?: ReadonlyArray<McpSchema.EventType>
  readonly eventQueue?: Queue.Queue<McpSchema.EventMessage>
  readonly failSend?: boolean
  readonly missing?: ReadonlyArray<string>
  readonly failRun?: boolean
  readonly onSend?: (sent: FakeSentMessage) => Effect.Effect<void>
  readonly onRun?: (ran: FakeRunCall) => Effect.Effect<void>
}

export const makeHarness = (options: HarnessOptions = {}) => {
  const sent: Array<FakeSentMessage> = []
  const ran: Array<FakeRunCall> = []
  const streamCursors: Array<string | null | undefined> = []

  const fakeMcp: Mcp.Interface = {
    awaitStartup: () => Effect.void,
    list: () => Effect.succeed([]),
    configProblems: Effect.succeed([]),
    add: (server) => Effect.fail(new McpSchema.ConfigError({ message: `not implemented: ${server}` })),
    remove: (server) => Effect.fail(new McpSchema.McpServerNotFound({ server, message: `not found: ${server}` })),
    connect: (server) => Effect.fail(new McpSchema.McpServerNotFound({ server, message: `not found: ${server}` })),
    disconnect: (server) => Effect.fail(new McpSchema.McpServerNotFound({ server, message: `not found: ${server}` })),
    tools: () => Effect.succeed([]),
    search: () => Effect.succeed([]),
    describe: (server, tool) =>
      Effect.fail(new McpSchema.McpToolNotFound({ server, tool, message: `not found: ${server}.${tool}` })),
    call: ({ server, tool }) =>
      Effect.fail(new McpSchema.ToolCallError({ server, tool, message: `not implemented: ${server}.${tool}` })),
    events: () => Effect.succeed(options.eventTypes ?? []),
    eventStream: (input) =>
      Stream.suspend(() => {
        streamCursors.push(input.cursor)

        if (!options.eventQueue) {
          return Stream.fail(
            new McpSchema.ToolCallError({ server: input.server, tool: "events/stream", message: "no event queue" }),
          )
        }

        return Stream.fromQueue(options.eventQueue)
      }),
    skills: () => Effect.succeed([]),
    read: ({ server, uri }) =>
      Effect.fail(new McpSchema.ToolCallError({ server, tool: "resources/read", message: `not implemented: ${uri}` })),
  }

  const fakeCodeMode: CodeMode.Interface = {
    execute: (request, executeOptions) =>
      options.executeCode
        ? options.executeCode(request, executeOptions)
        : Effect.succeed({
            outcome: "succeeded",
            value: null,
            logs: [],
            calls: [],
            storeWrites: { set: {}, delete: [] },
          }),
    check: () => Effect.succeed(Result.succeed(undefined)),
    declarations: () => Effect.succeed({ declarations: "", servers: [], toolCount: 0, problems: [] }),
  }

  const fakeSession: CoreSession.Interface = {
    run: (input) =>
      options.failRun
        ? Effect.fail(new SessionNotFound({ sessionId: "", message: "the run failed" }))
        : Effect.gen(function* () {
            const sessionId = Session.Id.make(`ses_0000000000aaChildRun${String(ran.length + 1).padStart(6, "0")}`)

            const record: FakeRunCall = {
              sessionId,
              agent: input.agent,
              root: input.root,
              prompt: input.prompt,
              request: input.request,
            }

            ran.push(record)

            if (options.onRun) yield* options.onRun(record)

            return {
              sessionId,
              harness: "claude" as const,
              provider: undefined,
              model: undefined,
              runtime: "herdr",
              decisions: {},
              trace: [],
              worktree: input.root,
            }
          }),
    send: (id, message, sender, request) =>
      options.failSend || options.missing?.includes(id)
        ? Effect.fail(new SessionNotFound({ sessionId: id, message: `missing session ${id}` }))
        : Effect.gen(function* () {
            const record: FakeSentMessage = { id, message, request, sender }
            sent.push(record)

            if (options.onSend) yield* options.onSend(record)

            return true
          }),
    admit: () => Effect.fail(new SessionNotFound({ sessionId: "", message: "not implemented" })),
    interrupt: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    archive: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    stop: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    handoff: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    get: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    result: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    status: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    lastStatus: () => Effect.succeed(undefined),
    statuses: () => Effect.succeed({}),
    read: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    list: () => Effect.succeed([]),
    check: () => Effect.void,
    inMemory: Effect.succeed({ tracked: 0, locks: 0, reconciles: 0 }),
    outdated: () => Effect.succeed([]),
    restart: () => Effect.void,
  }

  const tempLayout = Layer.effect(
    Layout,
    tempDirectory("vibest-auto-home-").pipe(Effect.flatMap((home) => Layout.make(home, `${home}/scratch`))),
  ).pipe(Layer.provide(bunServices))

  const layer = LayerNode.compile(
    LayerNode.group([Automation.node, AutomationStore.node, Bus.node, Database.node, ProjectStore.node]),
    {
      replacements: [
        Identity.node.replace(testIdentityLayer),
        PlatformNode.sqlClientLayer.replace(Layer.succeed(PlatformNode.SqlClientLayer, Layer.fresh(memorySqlOnly))),
        Mcp.node.replace(Layer.succeed(Mcp.Service, fakeMcp)),
        Git.node.replace(FakeGit.layers.pipe(Layer.provide(bunServices))),
        CodeMode.node.replace(Layer.succeed(CodeMode.Service, fakeCodeMode)),
        CoreSession.node.replace(Layer.succeed(CoreSession.Service, fakeSession)),
        Transcript.node.replace(Layer.mock(Transcript.Service, { userMessageCount: () => Effect.succeed(1) })),
        Reconcile.node.replace(
          Layer.succeed(Reconcile.Service, {
            check: () => Effect.void,
            compaction: () => Effect.void,
            firstDone: Effect.void,
            reconciles: Effect.succeed(1),
          }),
        ),
        PlatformNode.path.replace(bunServices),
        PlatformNode.fileSystem.replace(bunServices),
        PlatformNode.digest.replace(bunServices),
        PlatformNode.secureRandom.replace(fakeRandom),
        PlatformNode.layout.replace(tempLayout),
        Secret.node.replace(
          Layer.succeed(Secret.Service, {
            ...inertSecret,
            redact: (text) => text.replaceAll(VAULT, "<vibest-secret:vault>"),
            redactJson: (text) => text.replaceAll(VAULT, "<vibest-secret:vault>"),
          }),
        ),
      ],
    },
  )

  return { layer, sent, ran, streamCursors }
}
