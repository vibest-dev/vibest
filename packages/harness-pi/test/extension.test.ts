import type {
  AgentSettledEvent,
  ExtensionAPI,
  ExtensionContext,
  SessionStartEvent,
} from "@earendil-works/pi-coding-agent"
import { assert, describe, it } from "@effect/vitest"
import { HttpConnector } from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { buildStreamResponse } from "@vibest/client/unix-http"
import { Layout } from "@vibest/schema/layout"
import {
  Cause,
  ConfigProvider,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Path,
  Predicate,
  Ref,
  type Schema,
  Scope,
  Stream,
} from "effect"
import { HttpClient } from "effect/http"
import { TestClock } from "effect/testing"

import { extension } from "../src/extension.ts"
import { Pi, type PiApi } from "../src/pi.ts"

const encoder = new TextEncoder()

const jsonResponse = (request: Parameters<typeof buildStreamResponse>[0], status: number, body?: Schema.Json) =>
  buildStreamResponse(
    request,
    status,
    body === undefined ? [] : [["content-type", "application/json"]],
    body === undefined ? Stream.empty : Stream.make(encoder.encode(JSON.stringify(body))),
  )

type FakeContext = Pick<ExtensionContext, "mode" | "isIdle" | "getContextUsage"> & {
  readonly sessionManager: { readonly getSessionId: () => string }
  readonly ui: { readonly notify: (message: string) => void }
}

type SessionStartHandler = (event: SessionStartEvent, ctx: FakeContext) => Promise<void> | void

type SettledHandler = (event: AgentSettledEvent, ctx: FakeContext) => Promise<void> | void

type SentMessage = Parameters<ExtensionAPI["sendMessage"]>[0]

describe("@vibest/harness-pi extension", () => {
  it.effect(
    "reconnects after an interrupt-only SSE failure, delivers the next wake once, and does not reconnect after shutdown",
    () =>
      Effect.gen(function* () {
        const starts: Array<SessionStartHandler> = []

        const messages: Array<{
          readonly message: SentMessage
          readonly options: Parameters<ExtensionAPI["sendMessage"]>[1]
        }> = []

        const subscribeAttempts = yield* Ref.make(0)
        const takeAttempts = yield* Ref.make(0)
        const notes: Array<string> = []

        const on = (event: string, handler: SessionStartHandler) => {
          if (event === "session_start") starts.push(handler)

          return () => {
            const index = starts.indexOf(handler)

            if (index >= 0) starts.splice(index, 1)
          }
        }

        const api: PiApi = {
          on: on as PiApi["on"],
          sendMessage: (message, options) => {
            messages.push({ message, options })
          },
          appendEntry: () => {},
          sendUserMessage: () => {},
          setModel: async () => true,
          getThinkingLevel: () => "medium",
          setThinkingLevel: () => {},
          getCommands: () => [],
          registerCommand: () => {},
        }

        const httpClient = HttpClient.make((request, url) =>
          Effect.gen(function* () {
            if (url.pathname === "/api/server/ping") return jsonResponse(request, 200, { version: "0.0.8" })

            if (url.pathname === "/api/hook/pi/ready") return jsonResponse(request, 200, {})

            if (url.pathname === "/api/hook/pi/state") return jsonResponse(request, 204)

            if (url.pathname === "/api/inbox/subscribe") {
              const attempt = yield* Ref.updateAndGet(subscribeAttempts, (n) => n + 1)

              const stream =
                attempt === 1
                  ? Stream.failCause(Cause.interrupt())
                  : Stream.make(encoder.encode('data: {"type":"wake"}\n\n')).pipe(Stream.concat(Stream.never))

              return buildStreamResponse(request, 200, [["content-type", "text/event-stream"]], stream)
            }

            if (url.pathname === "/api/inbox/take") {
              const attempt = yield* Ref.updateAndGet(takeAttempts, (n) => n + 1)

              if (attempt === 1)
                return jsonResponse(request, 200, {
                  messageIds: [1],
                  content: "after interrupt",
                  detail: [{ sender: { type: "vibest" }, text: "after interrupt" }],
                })

              return jsonResponse(request, 204)
            }

            return jsonResponse(request, 404, { error: "not found" })
          }),
        )

        const config = ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            HOME: "/tmp/pi-test-home",
            VIBEST_HOME: "/tmp/pi-test-home",
            VIBEST_SESSION_ID: "ses_aaaaaaaaaaaa0000000000000A",
          }),
        )

        const env = Layer.mergeAll(
          Pi.layer(api),
          Layout.layer,
          Layer.succeed(HttpConnector.Service, () => httpClient),
          Layer.succeed(SocketConnector.Service, () => Effect.die("unexpected socket connect")),
          Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({})),
        ).pipe(Layer.provideMerge(Path.layer), Layer.provideMerge(config))

        const scope = yield* Scope.make()
        yield* Layer.buildWithScope(extension, scope).pipe(Effect.provide(env))

        const ctx: FakeContext = {
          mode: "tui",
          isIdle: () => true,
          sessionManager: { getSessionId: () => "pi-session" },
          ui: { notify: (message: string) => void notes.push(message) },
          getContextUsage: () => undefined,
        }

        for (const handler of starts)
          yield* Effect.promise(() => Promise.resolve(handler({ type: "session_start", reason: "startup" }, ctx)))

        yield* Effect.yieldNow
        yield* TestClock.adjust("500 millis")
        assert.strictEqual(yield* Ref.get(subscribeAttempts), 1)
        assert.strictEqual(messages.length, 0)

        yield* TestClock.adjust("2 seconds")
        yield* Effect.yieldNow
        yield* TestClock.adjust("500 millis")
        assert.strictEqual(yield* Ref.get(subscribeAttempts), 2)
        assert.strictEqual(yield* Ref.get(takeAttempts), 1)
        assert.strictEqual(messages.length, 1)
        assert.deepInclude(messages[0]?.message, { customType: "vibest", content: "after interrupt" })
        assert.deepStrictEqual(notes, [])

        yield* Scope.close(scope, Exit.void)
        yield* TestClock.adjust("10 seconds")
        yield* Effect.yieldNow
        assert.strictEqual(yield* Ref.get(subscribeAttempts), 2)
        assert.strictEqual(yield* Ref.get(takeAttempts), 1)
        assert.strictEqual(messages.length, 1)
      }),
  )

  it.effect("a steer Pi drops with an interrupted turn goes back to vibestd at once, before the next take", () =>
    Effect.gen(function* () {
      const starts: Array<SessionStartHandler> = []
      const settles: Array<SettledHandler> = []
      const sent: Array<Parameters<ExtensionAPI["sendMessage"]>[1]> = []
      const calls: Array<string> = []
      let idle = false

      const on = (event: string, handler: SessionStartHandler & SettledHandler) => {
        if (event === "session_start") starts.push(handler)

        if (event === "agent_settled") settles.push(handler)

        return () => {}
      }

      const api: PiApi = {
        on: on as PiApi["on"],
        sendMessage: (_message, options) => void sent.push(options),
        appendEntry: () => {},
        sendUserMessage: () => {},
        setModel: async () => true,
        getThinkingLevel: () => "medium",
        setThinkingLevel: () => {},
        getCommands: () => [],
        registerCommand: () => {},
      }

      const httpClient = HttpClient.make((request, url) =>
        Effect.sync(() => {
          const body = Predicate.isTagged(request.body, "Uint8Array") ? new TextDecoder().decode(request.body.body) : ""

          if (url.pathname === "/api/server/ping") return jsonResponse(request, 200, { version: "0.0.8" })

          if (url.pathname === "/api/hook/pi/ready") return jsonResponse(request, 200, {})

          if (url.pathname === "/api/inbox/subscribe")
            return buildStreamResponse(
              request,
              200,
              [["content-type", "text/event-stream"]],
              Stream.make(encoder.encode('data: {"type":"wake"}\n\n')).pipe(Stream.concat(Stream.never)),
            )

          if (url.pathname === "/api/inbox/take") {
            calls.push(`take ${body}`)

            return idle
              ? jsonResponse(request, 204)
              : jsonResponse(request, 200, {
                  messageIds: [7],
                  content: "steer",
                  detail: [{ sender: { type: "vibest" }, text: "steer" }],
                })
          }

          if (url.pathname === "/api/hook/pi/prompt" || url.pathname === "/api/hook/pi/execution-end")
            calls.push(`${url.pathname.slice("/api/hook/pi/".length)} ${body}`)

          return jsonResponse(request, 204)
        }),
      )

      const env = Layer.mergeAll(
        Pi.layer(api),
        Layout.layer,
        Layer.succeed(HttpConnector.Service, () => httpClient),
        Layer.succeed(SocketConnector.Service, () => Effect.die("unexpected socket connect")),
        Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({})),
      ).pipe(
        Layer.provideMerge(Path.layer),
        Layer.provideMerge(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              HOME: "/tmp/pi-test-home",
              VIBEST_HOME: "/tmp/pi-test-home",
              VIBEST_SESSION_ID: "ses_aaaaaaaaaaaa0000000000000A",
            }),
          ),
        ),
      )

      yield* Layer.build(extension).pipe(Effect.provide(env))

      const ctx: FakeContext = {
        mode: "tui",
        isIdle: () => idle,
        sessionManager: { getSessionId: () => "pi-session" },
        ui: { notify: () => {} },
        getContextUsage: () => undefined,
      }

      for (const handler of starts)
        yield* Effect.promise(() => Promise.resolve(handler({ type: "session_start", reason: "startup" }, ctx)))

      yield* TestClock.adjust("500 millis")
      assert.deepStrictEqual(sent, [{ deliverAs: "steer" }])
      calls.length = 0
      idle = true

      for (const handler of settles)
        yield* Effect.promise(() => Promise.resolve(handler({ type: "agent_settled", aborted: true }, ctx)))

      assert.deepStrictEqual(calls, [
        'execution-end {"type":"execution.end","reply":"","interrupted":true}',
        'prompt {"type":"accepted","messageIds":[7],"refused":true,"draft":true}',
        "take {}",
      ])
    }),
  )

  it.effect("a navigation Pi cancels is reported as a failure, not as gone back", () =>
    Effect.gen(function* () {
      const reports: Array<string> = []
      const box: Array<string> = []
      let command: ((args: string, ctx: never) => Promise<void>) | undefined

      const api: PiApi = {
        on: (() => () => {}) as PiApi["on"],
        sendMessage: () => {},
        appendEntry: () => {},
        sendUserMessage: () => {},
        setModel: async () => true,
        getThinkingLevel: () => "medium",
        setThinkingLevel: () => {},
        getCommands: () => [],
        registerCommand: (_name, { handler }) => {
          command = handler as typeof command
        },
      }

      const httpClient = HttpClient.make((request, url) =>
        Effect.sync(() => {
          if (url.pathname === "/api/server/ping") return jsonResponse(request, 200, { version: "0.0.8" })

          if (url.pathname === "/api/hook/pi/state" && Predicate.isTagged(request.body, "Uint8Array"))
            reports.push(new TextDecoder().decode(request.body.body))

          return jsonResponse(request, 204)
        }),
      )

      const env = Layer.mergeAll(
        Pi.layer(api),
        Layout.layer,
        Layer.succeed(HttpConnector.Service, () => httpClient),
        Layer.succeed(SocketConnector.Service, () => Effect.die("unexpected socket connect")),
        Layer.succeed(FileSystem.FileSystem, FileSystem.makeNoop({})),
      ).pipe(
        Layer.provideMerge(Path.layer),
        Layer.provideMerge(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              HOME: "/tmp/pi-test-home",
              VIBEST_HOME: "/tmp/pi-test-home",
              VIBEST_SESSION_ID: "ses_aaaaaaaaaaaa0000000000000A",
            }),
          ),
        ),
      )

      yield* Layer.build(extension).pipe(Effect.provide(env))

      const ctx = {
        mode: "tui",
        isIdle: () => true,
        sessionManager: {
          getSessionId: () => "pi-session",
          getEntry: () => ({ parentId: "entry-1" }),
          getLeafId: () => "entry-3",
        },
        navigateTree: async () => ({ cancelled: true }),
        ui: { notify: () => {}, getEditorText: () => "a draft", setEditorText: (text: string) => void box.push(text) },
        getContextUsage: () => undefined,
        model: undefined,
      }

      yield* Effect.promise(() => command!("rwd_1 entry-2", ctx as never))

      assert.strictEqual(reports.length, 1)
      assert.include(reports[0], "Pi did not go back to before this message")
      assert.deepStrictEqual(box, ["a draft"])
    }),
  )
})
