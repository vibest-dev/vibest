import { EndpointNotFound } from "@vibest/schema/error"
import { Effect, Layer, ManagedRuntime, Schema, Stream } from "effect"
import { FetchHttpClient } from "effect/http"
import { describe, expect, it } from "vitest"

import { type Heard, LiveEvents, promiseApi, remoteLayer, VibestClient } from "../src/api.ts"
import { tooOldOf } from "../src/connection-problem.ts"

describe("remote client", () => {
  it("sends every request to the server URL with the bearer token", async () => {
    const seen: { url: string; auth: string | null }[] = []

    const fetch: typeof globalThis.fetch = async (input, init) => {
      seen.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") })

      return new Response(
        JSON.stringify({ environmentId: "00000000-0000-4000-8000-000000000001", data: [], guests: [], cursor: {} }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      )
    }

    const runtime = ManagedRuntime.make(
      remoteLayer({ url: "http://192.168.1.5:4096", token: "secret" }, { expired: () => undefined }).pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      ),
    )

    await runtime.runPromise(
      Effect.flatMap(VibestClient, (client) => client["server.environment"]["environment.list"]()),
    )
    await runtime.dispose()

    expect(seen).toEqual([{ url: "http://192.168.1.5:4096/api/environment", auth: "Bearer secret" }])
  })

  it("knows a Vibest that does not have the calls of the chat", async () => {
    const body = Schema.encodeSync(EndpointNotFound)(new EndpointNotFound({ method: "GET", path: "/api/later" }))
    const fetch: typeof globalThis.fetch = async () => Response.json(body, { status: 404 })

    const runtime = ManagedRuntime.make(
      remoteLayer({ url: "http://192.168.1.5:4096", token: "secret" }, { expired: () => undefined }).pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      ),
    )

    const api = promiseApi(runtime)
    const environmentId = "00000000-0000-4000-8000-000000000001"
    const session = { sessionId: "ses_000000000001TestTestTestTe", environmentId }

    const refusals = await Promise.all(
      [
        api.messages(session.sessionId, environmentId),
        api.inbox(session),
        api.follow(() => undefined, new AbortController().signal, session),
      ].map((call) => call.then(() => null, tooOldOf)),
    )

    await runtime.dispose()

    expect(refusals).toEqual(["host", "host", "host"])
  })

  it("skips a message part and an event it does not know", async () => {
    const environmentId = "00000000-0000-4000-8000-000000000001"
    const text = { type: "text", text: "hello" }

    const page = {
      data: [{ id: "m1", role: "assistant", metadata: { harness: "pi" }, parts: [{ type: "invented", x: 1 }, text] }],
      cursor: {},
    }

    const event = (type: string, data: Readonly<Record<string, string>>) =>
      `data: ${JSON.stringify({ eventId: "evt_00000000000aRelayed0000000", createdAt: 1, environmentId, type, data })}\n\n`

    const fetch: typeof globalThis.fetch = async (input) =>
      /\/api\/event(\?types=session.message.updated&sessionId=ses_000000000001TestTestTestTe)?$/.test(String(input))
        ? new Response(event("project.invented", {}) + event("server.connected", { stream: "s1" }), {
            headers: { "content-type": "text/event-stream" },
          })
        : Response.json(page)

    const runtime = ManagedRuntime.make(
      remoteLayer({ url: "http://192.168.1.5:4096", token: "secret" }, { expired: () => undefined }).pipe(
        Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetch)),
      ),
    )

    const read = await promiseApi(runtime).messages("ses_000000000001TestTestTestTe", environmentId)

    const heard = (session?: Heard) =>
      runtime.runPromise(
        Effect.flatMap(LiveEvents, (live) => Stream.runCollect(live.subscribe(session).pipe(Stream.take(1)))),
      )

    const events = [
      ...(await heard()),
      ...(await heard({ sessionId: "ses_000000000001TestTestTestTe", environmentId })),
    ]

    await runtime.dispose()

    expect(read?.data[0]?.parts).toEqual([text])
    expect(events.map((item) => item.type)).toEqual(["server.connected", "server.connected"])
  })
})
