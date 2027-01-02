import { assert, describe, it } from "@effect/vitest"
import { HttpConnector } from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { buildStreamResponse } from "@vibest/client/unix-http"
import { Layout } from "@vibest/schema/layout"
import { ConfigProvider, Effect, Exit, Layer, Path, Predicate, Queue, type Schema, Scope, Stream } from "effect"
import { HttpClient } from "effect/http"
import { TestClock } from "effect/testing"

import type { Context, ContextEvent, ExecutionEvent, InboxEvent, Message, PromptEvent } from "../src/opencode.ts"
import { integration } from "../src/server.ts"

const encoder = new TextEncoder()

const jsonResponse = (request: Parameters<typeof buildStreamResponse>[0], status: number, body?: Schema.Json) =>
  buildStreamResponse(
    request,
    status,
    body === undefined ? [] : [["content-type", "application/json"]],
    body === undefined ? Stream.empty : Stream.make(encoder.encode(JSON.stringify(body))),
  )

type SubscribedEvent = ExecutionEvent | InboxEvent

type TakeReply = {
  readonly messageIds: ReadonlyArray<number>
  readonly content: string
  readonly detail: ReadonlyArray<{
    readonly sender: { readonly type: "user" } | { readonly type: "vibest" }
    readonly text: string
  }>
}

const makeChannel = <T>() => {
  const buffered: Array<T> = []
  const waiters: Array<(value: T) => void> = []

  return {
    push: (value: T) => {
      const waiter = waiters.shift()

      if (waiter !== undefined) waiter(value)
      else buffered.push(value)
    },
    take: () =>
      buffered.length > 0
        ? Promise.resolve(buffered.shift()!)
        : new Promise<T>((resolve) => void waiters.push(resolve)),
  }
}

const makeHarness = Effect.gen(function* () {
  const sse = yield* Queue.unbounded<string>()
  const hostEvents = makeChannel<SubscribedEvent>()
  const prompts: Array<Parameters<Context["session"]["prompt"]>[0]> = []
  const synthetics: Array<Parameters<Context["session"]["synthetic"]>[0]> = []
  const interrupts: Array<Parameters<Context["session"]["interrupt"]>[0]> = []
  const hookCalls: Array<{ readonly hook: string; readonly body: Schema.JsonObject }> = []
  const states: Array<Schema.JsonObject> = []
  const takes: Array<TakeReply> = []
  let promptHook: ((event: PromptEvent) => Promise<void>) | undefined
  let nextExecution = 1
  let openExecution: number | undefined
  let contextMessages: ReadonlyArray<Message> = []

  const ctx: Context = {
    options: { session: "ses_1" },
    location: { directory: "/work" },
    session: {
      hook: (async (
        name: "prompt" | "context",
        callback: ((event: PromptEvent) => Promise<void>) | ((event: ContextEvent) => void),
      ) => {
        if (name === "prompt") promptHook = callback as (event: PromptEvent) => Promise<void>

        return { dispose: async () => {} }
      }) as Context["session"]["hook"],
      switchModel: async () => {},
      interrupt: async (input) => {
        interrupts.push(input)

        return {}
      },
      prompt: async (input) => {
        prompts.push(input)
      },
      synthetic: async (input) => {
        synthetics.push(input)

        return {}
      },
      context: async () => contextMessages,
      get: async () => ({ model: { providerID: "zai", id: "glm-5.4" } }),
      form: { reply: async () => {}, cancel: async () => {} },
      command: async () => {},
      compact: async () => ({}),
      create: async () => ({ id: "ses_1" }),
    },
    rpc: { register: async () => ({ dispose: async () => {} }) },
    model: {
      default: async () => ({}),
      list: async () => ({
        data: [{ providerID: "zai", id: "glm-5.4", name: "GLM-5.4", variants: [], limit: { context: 200_000 } }],
      }),
    },
    command: { list: async () => ({ data: [] }) },
    skill: { list: async () => ({ data: [] }) },
    tool: { hook: async () => ({ dispose: async () => {} }) },
    event: {
      subscribe: ({ signal }) => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => {
            if (signal.aborted) return { done: true as const, value: undefined }
            const value = await hostEvents.take()

            return { done: false as const, value }
          },
        }),
      }),
    },
  }

  const httpClient = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const raw = Predicate.isTagged(request.body, "Uint8Array") ? new TextDecoder().decode(request.body.body) : ""

      if (url.pathname === "/api/server/ping") return jsonResponse(request, 200, { version: "0.0.8" })

      if (url.pathname === "/api/hook/opencode/ready") return jsonResponse(request, 200, { processId: 1 })

      if (url.pathname === "/api/hook/opencode/state") {
        states.push(JSON.parse(raw) as Schema.JsonObject)

        return jsonResponse(request, 204)
      }

      if (url.pathname === "/api/inbox/subscribe")
        return buildStreamResponse(
          request,
          200,
          [["content-type", "text/event-stream"]],
          Stream.fromQueue(sse).pipe(Stream.map((chunk) => encoder.encode(chunk))),
        )

      if (url.pathname === "/api/inbox/take") {
        const next = takes.shift()

        return next === undefined ? jsonResponse(request, 204) : jsonResponse(request, 200, next)
      }

      if (url.pathname === "/api/hook/opencode/prompt") {
        const body = JSON.parse(raw) as Schema.JsonObject
        hookCalls.push({ hook: "prompt", body })

        if (body.refused === true) return jsonResponse(request, 204)

        if (body.type === "accepted" && Array.isArray(body.messageIds)) {
          const executionId = openExecution ?? nextExecution++
          openExecution = executionId

          return jsonResponse(request, 200, { executionId })
        }

        if (body.type === "input") {
          const executionId = nextExecution++
          openExecution = executionId

          return jsonResponse(request, 200, { executionId })
        }

        return jsonResponse(request, 204)
      }

      if (url.pathname === "/api/hook/opencode/execution-end") {
        const body = JSON.parse(raw) as Schema.JsonObject
        hookCalls.push({ hook: "execution-end", body })
        openExecution = undefined

        return jsonResponse(request, 204)
      }

      return jsonResponse(request, 404, { error: "not found" })
    }),
  )

  const env = Layer.mergeAll(
    Layout.layer,
    Layer.succeed(HttpConnector.Service, () => httpClient),
    Layer.succeed(SocketConnector.Service, () => Effect.die("unexpected socket connect")),
  ).pipe(
    Layer.provideMerge(Path.layer),
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          HOME: "/tmp/opencode-test-home",
          VIBEST_HOME: "/tmp/opencode-test-home",
        }),
      ),
    ),
  )

  const scope = yield* Scope.make()
  yield* Layer.buildWithScope(integration(ctx, "ses_aaaaaaaaaaaa0000000000000A"), scope).pipe(Effect.provide(env))

  const flush = Effect.gen(function* () {
    for (let i = 0; i < 8; i++) {
      yield* Effect.yieldNow
      yield* TestClock.adjust("10 millis")
    }
  })

  yield* flush

  return {
    prompts,
    synthetics,
    interrupts,
    hookCalls,
    takes,
    states,
    flush,
    setReply: (text: string) => {
      contextMessages = [{ id: "a1", type: "assistant", content: [{ type: "text", text }] }]
    },
    setContext: (id: string) => {
      const tokens = { input: 7157, output: 1200, reasoning: 0, cache: { read: 64, write: 0 } }
      contextMessages = [{ id, type: "assistant", tokens }]
    },
    emitPrompt: (event: PromptEvent) => Effect.promise(() => promptHook!(event)),
    emitEvent: (event: SubscribedEvent) => Effect.sync(() => hostEvents.push(event)),
    emitSignal: (signal: Schema.JsonObject) => Queue.offer(sse, `data: ${JSON.stringify(signal)}\n\n`),
    close: () => Scope.close(scope, Exit.void),
  }
})

describe("@vibest/harness-opencode server", () => {
  it.effect(
    "defers steer acknowledgement until OpenCode delivers the inbox item, and resumes the steer after interrupt",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness

        yield* h.emitPrompt({ sessionID: "ses_1", messageID: "m1", prompt: { text: "Write a long answer" } })
        yield* h.flush
        assert.deepStrictEqual(h.hookCalls, [{ hook: "prompt", body: { type: "input", text: "Write a long answer" } }])

        h.takes.push({
          messageIds: [9],
          content: "Steer: arrived while you worked.\n\nStop at plant 3",
          detail: [{ sender: { type: "user" }, text: "Stop at plant 3" }],
        })
        yield* h.emitSignal({ type: "wake" })
        yield* h.flush

        assert.lengthOf(h.prompts, 1)
        assert.strictEqual(h.prompts[0]?.delivery, "steer")

        yield* h.emitPrompt({
          sessionID: "ses_1",
          messageID: "m9",
          prompt: { text: "Message from User\n\nSteer: arrived while you worked.\n\nStop at plant 3" },
          metadata: { vibest: { ids: [9] } },
        })
        yield* h.emitEvent({
          type: "session.inbox.enqueued",
          data: {
            sessionID: "ses_1",
            inboxID: "m9",
            item: { payload: { metadata: { vibest: { ids: [9] } } } },
          },
        })
        yield* h.flush

        assert.lengthOf(h.hookCalls, 1)

        yield* h.emitSignal({ type: "interrupt", executionId: 1 })
        yield* h.flush
        assert.deepStrictEqual(h.interrupts, [{ sessionID: "ses_1", resume: true }])

        h.setReply("partial")
        yield* h.emitEvent({ type: "session.execution.interrupted", data: { sessionID: "ses_1", reason: "user" } })
        yield* h.flush
        yield* h.emitEvent({ type: "session.execution.started", data: { sessionID: "ses_1" } })
        yield* h.emitEvent({ type: "session.inbox.delivered", data: { sessionID: "ses_1", inboxID: "m9" } })
        yield* h.flush

        h.setReply("Stopped at plant 3.")
        yield* h.emitEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_1" } })
        yield* h.flush

        assert.deepStrictEqual(h.hookCalls.slice(1), [
          {
            hook: "execution-end",
            body: { type: "execution.end", reply: "partial", interrupted: true, executionId: 1 },
          },
          { hook: "prompt", body: { type: "accepted", messageIds: [9] } },
          { hook: "execution-end", body: { type: "execution.end", reply: "Stopped at plant 3.", executionId: 2 } },
        ])

        yield* h.close()
      }),
  )

  it.effect("returns a cancelled synthetic steer back to vibestd without acknowledging it prematurely", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness

      yield* h.emitPrompt({ sessionID: "ses_1", messageID: "m1", prompt: { text: "start" } })
      yield* h.flush

      h.takes.push({
        messageIds: [11],
        content: "Steer: arrived while you worked.\n\nNotice",
        detail: [{ sender: { type: "vibest" }, text: "Notice" }],
      })
      yield* h.emitSignal({ type: "wake" })
      yield* h.flush

      assert.lengthOf(h.synthetics, 1)
      assert.strictEqual(h.synthetics[0]?.delivery, "steer")
      assert.lengthOf(h.hookCalls, 1)

      yield* h.emitEvent({
        type: "session.inbox.enqueued",
        data: {
          sessionID: "ses_1",
          inboxID: "m11",
          item: { payload: { metadata: { vibest: { ids: [11] } } } },
        },
      })
      yield* h.emitEvent({ type: "session.inbox.cancelled", data: { sessionID: "ses_1", inboxID: "m11" } })
      yield* h.flush

      assert.deepStrictEqual(h.hookCalls.at(-1), {
        hook: "prompt",
        body: { type: "accepted", messageIds: [11], refused: true, draft: true },
      })

      yield* h.close()
    }),
  )

  it.effect(
    "defers a user prompt typed while busy so it only starts a new turn if delivered after the current turn ends",
    () =>
      Effect.gen(function* () {
        const h = yield* makeHarness

        yield* h.emitPrompt({ sessionID: "ses_1", messageID: "m1", prompt: { text: "first" } })
        yield* h.flush

        yield* h.emitPrompt({ sessionID: "ses_1", messageID: "m2", prompt: { text: "mid turn" } })
        yield* h.emitPrompt({ sessionID: "ses_1", messageID: "m3", prompt: { text: "next turn" } })
        yield* h.emitEvent({ type: "session.inbox.delivered", data: { sessionID: "ses_1", inboxID: "m2" } })
        yield* h.flush

        assert.deepStrictEqual(h.hookCalls, [{ hook: "prompt", body: { type: "input", text: "first" } }])

        h.setReply("done 1")
        yield* h.emitEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_1" } })
        yield* h.flush
        yield* h.emitEvent({ type: "session.execution.started", data: { sessionID: "ses_1" } })
        yield* h.emitEvent({ type: "session.inbox.delivered", data: { sessionID: "ses_1", inboxID: "m3" } })
        yield* h.flush

        assert.deepStrictEqual(h.hookCalls.slice(1), [
          { hook: "execution-end", body: { type: "execution.end", reply: "done 1", executionId: 1 } },
          { hook: "prompt", body: { type: "input", text: "next turn" } },
        ])

        yield* h.close()
      }),
  )

  const step = (cost: number) =>
    ({
      type: "session.step.ended",
      data: {
        sessionID: "ses_1",
        cost,
        tokens: { input: 7157, output: 1200, reasoning: 0, cache: { read: 64, write: 0 } },
      },
    }) as const

  const bothSteps = { written: 2400, cached: 128, cost: 0.75 }

  it.effect("counts the calls before a message sent now in a first turn", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness

      yield* h.emitPrompt({ sessionID: "ses_1", messageID: "m1", prompt: { text: "first" } })
      yield* h.emitEvent(step(0.5))
      yield* h.flush
      h.takes.push({
        messageIds: [9],
        content: "Stop at plant 3",
        detail: [{ sender: { type: "user" }, text: "Stop at plant 3" }],
      })
      yield* h.emitSignal({ type: "wake" })
      yield* h.flush
      h.setContext("a2")
      yield* h.emitEvent(step(0.25))
      yield* h.emitEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_1" } })
      yield* h.flush

      assert.lengthOf(h.prompts, 1)
      assert.deepInclude(h.states.at(-1), {
        usage: { window: { measured: 8421, limit: 200_000 }, turn: bothSteps },
      })

      yield* h.close()
    }),
  )

  it.effect("counts the calls before a compaction in the middle of a tool run", () =>
    Effect.gen(function* () {
      const h = yield* makeHarness

      yield* h.emitPrompt({ sessionID: "ses_1", messageID: "m1", prompt: { text: "first" } })
      yield* h.emitEvent(step(0.5))
      yield* h.emitEvent({
        type: "session.compaction.ended",
        data: {
          sessionID: "ses_1",
          reason: "auto",
          cost: 0.125,
          tokens: { input: 9000, output: 300, reasoning: 0, cache: { read: 32, write: 0 } },
        },
      })
      yield* h.flush
      h.setContext("a3")
      yield* h.emitEvent(step(0.25))
      yield* h.emitEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_1" } })
      yield* h.flush

      assert.deepInclude(h.states.at(-1), {
        usage: { window: { measured: 8421, limit: 200_000 }, turn: { written: 2700, cached: 160, cost: 0.875 } },
      })

      yield* h.close()
    }),
  )
})
