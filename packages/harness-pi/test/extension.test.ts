import type { ExtensionAPI, ExtensionContext, SessionStartEvent } from "@earendil-works/pi-coding-agent"
import { assert, describe, it } from "@effect/vitest"
import { HttpConnector } from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { buildStreamResponse } from "@vibest/client/unix-http"
import { Layout } from "@vibest/schema/layout"
import { Cause, ConfigProvider, Effect, Exit, FileSystem, Layer, Path, Ref, type Schema, Scope, Stream } from "effect"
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
          sendUserMessage: () => {},
          setModel: async () => true,
          getThinkingLevel: () => "medium",
          setThinkingLevel: () => {},
          getCommands: () => [],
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
})
