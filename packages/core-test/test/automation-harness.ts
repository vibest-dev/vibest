import { Automation, AutomationStore } from "@vibest/core/automation"
import { Bus } from "@vibest/core/bus"
import { CodeMode } from "@vibest/core/codemode"
import { Database } from "@vibest/core/database/database"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Mcp } from "@vibest/core/mcp"
import { ProjectStore } from "@vibest/core/project/store"
import { Secret } from "@vibest/core/secret/secret"
import { Session } from "@vibest/core/session"
import { SendRefused } from "@vibest/core/session/sends"
import { Git } from "@vibest/core/worktree/git"
import type { CodeMode as CodeModeSchema } from "@vibest/schema/codemode"
import type { Actor } from "@vibest/schema/event"
import { Layout } from "@vibest/schema/layout"
import { Mcp as McpSchema } from "@vibest/schema/mcp"
import { SessionNotFound } from "@vibest/schema/session"
import { memorySqlite, services as bunServices } from "@vibest/testkit/bun"
import { inertSecret, tempDirectory } from "@vibest/testkit/fakes"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, Layer, Queue, Result, Stream } from "effect"

import { FakeGit } from "../../core/fakes/fake-git.ts"

export const SESSION_ID = "11111111-1111-4111-8111-111111111111"
export const PROJECT_ID = "prj_000000000001ProjectAAAAAAA"

interface FakeSentMessage {
  readonly id: string
  readonly message: string
  readonly request?: string | undefined
  readonly sender?: Actor | undefined
}

interface FakeRunCall {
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
  readonly refused?: ReadonlyArray<string>
  readonly onSend?: (sent: FakeSentMessage) => Effect.Effect<void>
}

export const makeHarness = (options: HarnessOptions = {}) => {
  const sent: Array<FakeSentMessage> = []
  const ran: Array<FakeRunCall> = []
  const streamCursors: Array<string | null | undefined> = []

  const fakeMcp: Mcp.Interface = {
    awaitStartup: () => Effect.void,
    list: () => Effect.succeed([]),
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
            ok: true,
            value: null,
            logs: [],
            calls: [],
            storeWrites: { set: {}, delete: [] },
          }),
    check: () => Result.succeed(undefined),
    declarations: () => Effect.succeed({ declarations: "", servers: [], toolCount: 0, problems: [] }),
  }

  const send = (id: string, message: string, sender?: Actor, request?: string) =>
    options.failSend || options.missing?.includes(id)
      ? Effect.fail(new SessionNotFound({ sessionId: id, message: `missing session ${id}` }))
      : Effect.gen(function* () {
          const record: FakeSentMessage = { id, message, request, sender }
          sent.push(record)

          if (options.onSend) yield* options.onSend(record)

          return true
        })

  const permit = (
    from: { readonly sessionId: string },
    input: string,
  ): Effect.Effect<{ readonly id: string; readonly mine: string | undefined }, SendRefused> =>
    options.refused?.includes(input)
      ? Effect.fail(new SendRefused({ message: `${input} is not linked from ${from.sessionId}` }))
      : Effect.succeed({ id: input, mine: undefined })

  const fakeSession: Session.Interface = {
    run: (input) =>
      Effect.sync(() => {
        ran.push({ agent: input.agent, root: input.root, prompt: input.prompt, request: input.request })

        return {
          sessionId: `child-${ran.length}`,
          harness: "claude",
          provider: undefined,
          model: undefined,
          runtime: "herdr",
          decidedBy: {},
          trace: [],
          worktree: input.root,
        }
      }),
    send,
    permit,
    admit: (from, input, message, request) =>
      permit(from, input).pipe(
        Effect.flatMap(({ id }) => send(id, message, { type: "session", sessionId: from.sessionId }, request)),
        Effect.map((queued) => ({ sessionId: input, queued })),
      ),
    interrupt: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    archive: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    stop: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    handoff: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    get: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    read: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    seen: (id) => Effect.fail(new SessionNotFound({ sessionId: id, message: "not implemented" })),
    list: () => Effect.succeed([]),
    check: () => Effect.void,
    userPrompt: () => Effect.succeed(undefined),
    typeTaken: () => Effect.void,
    inMemory: Effect.succeed({ tracked: 0, locks: 0, reconciles: 0 }),
    outdated: Effect.succeed([]),
    restart: () => Effect.void,
  }

  const tempLayout = Layer.effect(Layout, tempDirectory("vibest-auto-home-").pipe(Effect.flatMap(Layout.make))).pipe(
    Layer.provide(bunServices),
  )

  const layer = LayerNode.compile(
    LayerNode.group([Automation.node, AutomationStore.node, Bus.node, Database.node, ProjectStore.node]),
    {
      replacements: [
        PlatformNode.sqlClientLayer.replace(Layer.succeed(PlatformNode.SqlClientLayer, Layer.fresh(memorySqlite))),
        Mcp.node.replace(Layer.succeed(Mcp.Service, fakeMcp)),
        Git.node.replace(FakeGit.layers.pipe(Layer.provide(bunServices))),
        CodeMode.node.replace(Layer.succeed(CodeMode.Service, fakeCodeMode)),
        Session.node.replace(Layer.succeed(Session.Service, fakeSession)),
        PlatformNode.path.replace(bunServices),
        PlatformNode.fileSystem.replace(bunServices),
        PlatformNode.layout.replace(tempLayout),
        Secret.node.replace(Layer.succeed(Secret.Service, inertSecret)),
      ],
    },
  )

  return { layer, sent, ran, streamCursors }
}
