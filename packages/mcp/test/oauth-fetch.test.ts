import { Clock, Effect, Layer, Logger } from "effect"
import { SecureRandom } from "effect/crypto"
import { expect, it } from "vitest"

import { loggedFetch } from "../src/oauth-fetch.ts"

it("uses a new request UUID and the captured clock on each SDK invocation", async () => {
  const draws: number[] = []
  const logs: unknown[] = []
  let now = 100

  const clock = Layer.mock(Clock.Clock, {
    currentTimeMillisUnsafe: () => now,
    currentTimeNanosUnsafe: () => BigInt(now) * 1_000_000n,
    monotonicTimeNanosUnsafe: () => BigInt(now) * 1_000_000n,
  })

  const random = Layer.succeed(
    SecureRandom.SecureRandom,
    SecureRandom.make((size) => {
      draws.push(size)

      if (draws.length === 3) throw new Error("entropy unavailable")

      return new Uint8Array(size).fill(draws.length)
    }),
  )

  const logger = Logger.make((entry) => {
    const { message, annotations } = Logger.formatStructured.log(entry)
    logs.push([annotations.requestID, message])
  })

  const serverUrl = "https://example.invalid/mcp"
  const failure = new Error("offline")

  await Effect.runPromise(
    Effect.gen(function* () {
      const request = yield* loggedFetch({
        server: "example",
        serverUrl,
        baseFetch: async () => {
          now += 17

          if (draws.length === 2) throw failure

          return new Response(null, { status: 401 })
        },
      })

      expect(draws).toEqual([])
      expect((yield* Effect.promise(() => request(serverUrl))).status).toBe(401)
      yield* Effect.promise(() => expect(request(serverUrl)).rejects.toThrow("offline"))
      yield* Effect.promise(() => expect(request(serverUrl)).rejects.toThrow("entropy unavailable"))
    }).pipe(Effect.scoped, Effect.provide([clock, random, Logger.layer([logger])])),
  )

  expect(now).toBe(134)
  expect(draws).toEqual([16, 16, 16])
  expect(logs).toEqual([
    ["01010101-0101-4101-8101-010101010101", ["mcp http authentication rejected", { status: 401, durationMs: 17 }]],
    ["02020202-0202-4202-8202-020202020202", ["mcp http request failed", { error: "offline", durationMs: 17 }]],
  ])
})
