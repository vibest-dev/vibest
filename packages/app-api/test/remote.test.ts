import { Effect, Layer, ManagedRuntime } from "effect"
import { FetchHttpClient } from "effect/http"
import { describe, expect, it } from "vitest"

import { remoteLayer, VibestClient } from "../src/api.ts"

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
})
