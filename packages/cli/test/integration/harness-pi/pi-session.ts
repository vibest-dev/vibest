import type { ExtensionAPI, ExtensionUIContext } from "@earendil-works/pi-coding-agent"
import { testLayer } from "@vibest/cli/fakes/fakes"
import { test as rpcTest } from "@vibest/cli/fakes/rpc-helpers"
import { type TestServices } from "@vibest/cli/fakes/session"
import { CLAUDE, AGY, PI } from "@vibest/core/fakes/harnesses"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { Project } from "@vibest/core/project"
import { extension, services } from "@vibest/harness-pi/src/extension.ts"
import { type HostFacts, Pi, PI as PI_HOST, type PiApi } from "@vibest/harness-pi/src/pi.ts"
import { piRequest } from "@vibest/plugin-harnesses/pi-request"
import { Layout } from "@vibest/schema/layout"
import { ConfigProvider, Effect, FileSystem, Layer, type Schema, Scope } from "effect"

export type FakeEvent = Schema.JsonObject

export type FakeContext = {
  readonly mode?: string
  readonly hasUI?: boolean
  readonly cwd?: string
  readonly isIdle?: () => boolean
  readonly abort?: () => void
  readonly sessionManager?: { readonly getSessionId: () => string }
  readonly ui?: { readonly notify: (message: string) => void } & Partial<
    Pick<ExtensionUIContext, "select" | "confirm" | "input">
  >
  readonly getContextUsage?: () => { readonly tokens: number | null; readonly contextWindow: number } | undefined
}

export type FakeAnswer = Schema.Json | undefined | void

export type FakeHandler = (e: FakeEvent, ctx: FakeContext) => FakeAnswer | Promise<FakeAnswer>

export type SentMessage = Parameters<ExtensionAPI["sendMessage"]>[0]

export const PULLED_PI = {
  ...PI,
  delivery: "pull" as const,
  switchModel: "session" as const,
  switchWithoutModel: true,
  request: (event: Schema.JsonObject) => Effect.succeed(piRequest(event)),
}

export const pulled = {
  harnesses: [PULLED_PI, CLAUDE, AGY],
  models: ["glm-5.4-air", "locked", "broken"],
}

export const pulling = () => testLayer(pulled)

export const test = <E>(
  name: string,
  program: Effect.Effect<void, E, TestServices | Project.Service | Scope.Scope>,
  timeout?: number,
) => rpcTest(name, Effect.scoped(program), pulled, timeout)

export const noProcess = FakeSpawner.make(() => Effect.die("unit tests start no process")).layer

export const session = (env: Record<string, string>, host: HostFacts = PI_HOST) =>
  Effect.gen(function* () {
    const layout = yield* Layout
    const fs = yield* FileSystem.FileSystem
    const statuses: Array<string> = []
    const unused = Effect.die("unexpected tty operation")

    const file: FileSystem.File = {
      [FileSystem.FileTypeId]: FileSystem.FileTypeId,
      stat: unused,
      seek: () => unused,
      sync: unused,
      read: () => unused,
      readAlloc: () => unused,
      truncate: () => unused,
      writeAll: () => unused,
      write: (bytes: Uint8Array) =>
        Effect.sync(() => {
          statuses.push(new TextDecoder().decode(bytes))

          return bytes.length
        }),
    }

    const noTty = Layer.succeed(
      FileSystem.FileSystem,
      FileSystem.makeNoop({
        ...fs,
        open: (path, options) => (path === "/dev/tty" ? Effect.succeed(file) : fs.open(path, options)),
      }),
    )

    const handlers = new Map<string, Array<FakeHandler>>()
    const messages: Array<{ message: SentMessage; options: Parameters<ExtensionAPI["sendMessage"]>[1] }> = []
    const renderers: Array<unknown> = []
    const controls: Array<string> = []
    const entries: Array<unknown> = []
    const efforts = ["low", "medium", "high"] as const
    let effort: (typeof efforts)[number] = "high"

    const fake: Pick<ExtensionAPI, "sendMessage" | "registerToolRenderer"> & {
      on: (event: string, handler: FakeHandler) => () => void
    } = {
      on: (event, handler) => {
        handlers.set(event, [...(handlers.get(event) ?? []), handler])

        return () =>
          handlers.set(
            event,
            (handlers.get(event) ?? []).filter((h) => h !== handler),
          )
      },
      sendMessage: (message, options) => void messages.push({ message, options }),
      registerToolRenderer: (resolver) => void renderers.push(resolver),
    }

    const controlled: Omit<PiApi, "on" | "sendMessage"> = {
      appendEntry: (customType, data) => void entries.push({ customType, data }),
      registerCommand: () => {},
      sendUserMessage: (content) => void controls.push(`say ${String(content)}`),
      setModel: async ({ provider, id }) => {
        if (id === "broken") throw new Error("the model list is broken")
        controls.push(`model ${provider}/${id}`)

        return id !== "locked"
      },
      getThinkingLevel: () => effort,
      setThinkingLevel: (level) => {
        effort = efforts.find((each) => each === level) ?? "high"
        controls.push(`effort ${effort}`)
      },
      getCommands: () => [
        {
          name: "fix",
          description: "Fix it",
          source: "prompt",
          sourceInfo: { path: "fix.md", source: "local", scope: "user", origin: "top-level" },
        },
        {
          name: "llama",
          description: "Manage local models",
          source: "extension",
          sourceInfo: { path: "builtin:llama", source: "builtin", scope: "temporary", origin: "top-level" },
        },
      ],
    }

    const api = {
      ...(fake as Pick<ExtensionAPI, "on" | "sendMessage" | "registerToolRenderer">),
      ...controlled,
    }

    const emit = (event: string, e: FakeEvent = {}, ctx: FakeContext = {}) =>
      Effect.promise(async () => {
        const results: Array<FakeAnswer> = []

        const full = {
          sessionManager: { getSessionId: () => "pi-session" },
          isIdle: () => true,
          getContextUsage: () => undefined,
          ...ctx,
        }

        for (const h of handlers.get(event) ?? []) results.push(await h(e, full))

        return results
      })

    const config = ConfigProvider.layer(
      ConfigProvider.fromUnknown({ HOME: layout.home, VIBEST_HOME: layout.home, ...env }),
    )

    yield* Effect.promise(() =>
      Pi.runMain(
        api,
        extension.pipe(Layer.provide(Layer.mergeAll(services, noTty, noProcess)), Layer.provide(config)),
        host,
      ),
    )

    yield* Effect.addFinalizer(() => emit("session_shutdown"))

    return { handlers, messages, renderers, controls, entries, statuses, emit }
  })

export const tuiStart = {
  mode: "tui",
  hasUI: true,
  isIdle: () => true,
  sessionManager: { getSessionId: () => "s" },
  ui: { notify: () => {} },
}

export const finishExecution = (
  s: { readonly emit: (event: string, e?: FakeEvent, ctx?: FakeContext) => Effect.Effect<ReadonlyArray<FakeAnswer>> },
  ids: ReadonlyArray<number>,
) =>
  Effect.gen(function* () {
    yield* s.emit("message_start", { message: { role: "custom", customType: "vibest", details: { ids } } }, tuiStart)
    yield* s.emit("agent_end", { messages: [] }, tuiStart)
    yield* s.emit("agent_settled", { aborted: false }, tuiStart)
  })

export const idsOf = (message: SentMessage) => (message.details as { ids: ReadonlyArray<number> }).ids

export const executionEnd = (mode: string, sessionId: string, notes: Array<string> = []) => ({
  mode,
  sessionManager: { getSessionId: () => sessionId },
  ui: { notify: (message: string) => void notes.push(message) },
})

export const idleRow = <H extends "pi" | "claude" | "omp">(harnessId: H) => ({
  agent: "general",
  name: "n",
  harnessId,
  provider: null,
  model: null,
  harnessSessionId: null,
  runtime: "herdr",
  terminal: { id: "test/p0" },
  status: "idle" as const,
  startedAt: 1,
  exitedAt: 1,
  executionState: "none" as const,
  executionPromptedAt: 0,
  createdAt: 1,
  lastActiveAt: 1,
})
