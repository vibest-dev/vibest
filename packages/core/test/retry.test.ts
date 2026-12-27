import { assert, describe, it } from "@effect/vitest"
import { AIError } from "@opencode/ai/effect"
import { Retry } from "@vibest/core/provider/retry"
import { Clock, Duration, Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"

const http = (status: number, headers: Readonly<Record<string, string>> = {}) => ({
  url: "https://provider.test/v1",
  status,
  headers: { ...headers },
})

const rateLimit = (retryAfterMs?: number) =>
  new AIError({
    reason: new AIError.RateLimit({ message: "limited", ...(retryAfterMs !== undefined && { retryAfterMs }) }),
  })

const providerFailure = (status: number, headers?: Readonly<Record<string, string>>) =>
  new AIError({ reason: new AIError.Provider({ message: "down", problem: "unknown", http: http(status, headers) }) })

const networkFailure = (options: { readonly code?: string; readonly delivery?: "not-sent" | "ambiguous" }) =>
  new AIError({
    reason: new AIError.Network({
      message: "lost",
      transport: "http",
      operation: "request",
      ...options,
    }),
  })

describe("Retry.retryOneShot", () => {
  it.effect("retries rate limits at most three times and honors Retry-After capped at fifteen minutes", () =>
    Effect.gen(function* () {
      const seen: Array<number> = []

      const fiber = yield* Effect.forkChild(
        Retry.retryOneShot(
          Effect.gen(function* () {
            seen.push(yield* Clock.currentTimeMillis)

            return yield* Effect.fail(rateLimit(Duration.toMillis("20 minutes")))
          }),
        ).pipe(Effect.flip),
      )

      yield* TestClock.adjust("15 minutes")
      yield* TestClock.adjust("15 minutes")
      yield* TestClock.adjust("15 minutes")
      const error = yield* Fiber.join(fiber)

      assert.strictEqual(error.reason._tag, "RateLimit")
      assert.lengthOf(seen, 4)
      assert.strictEqual(seen[1]! - seen[0]!, Duration.toMillis("15 minutes"))
      assert.strictEqual(seen[2]! - seen[1]!, Duration.toMillis("15 minutes"))
      assert.strictEqual(seen[3]! - seen[2]!, Duration.toMillis("15 minutes"))
    }),
  )

  it.effect("honors x-should-retry headers, provider 503/529, and not-sent network failures", () =>
    Effect.gen(function* () {
      let refusedCalls = 0

      yield* Effect.flip(
        Retry.retryOneShot(
          Effect.suspend(() => {
            refusedCalls += 1

            return Effect.fail(providerFailure(503, { "x-should-retry": "false" }))
          }),
        ),
      )
      assert.strictEqual(refusedCalls, 1)

      let ambiguousCalls = 0

      yield* Effect.flip(
        Retry.retryOneShot(
          Effect.suspend(() => {
            ambiguousCalls += 1

            return Effect.fail(networkFailure({ delivery: "ambiguous" }))
          }),
        ),
      )
      assert.strictEqual(ambiguousCalls, 1)

      let serverCalls = 0

      yield* Effect.flip(
        Retry.retryOneShot(
          Effect.suspend(() => {
            serverCalls += 1

            return Effect.fail(providerFailure(500))
          }),
        ),
      )
      assert.strictEqual(serverCalls, 1)

      const retried = (failure: AIError) =>
        Effect.gen(function* () {
          let calls = 0

          const fiber = yield* Effect.forkChild(
            Retry.retryOneShot(
              Effect.suspend(() => {
                calls += 1

                return calls < 2 ? Effect.fail(failure) : Effect.succeed("ok")
              }),
            ),
          )

          yield* TestClock.adjust("10 seconds")
          assert.strictEqual(yield* Fiber.join(fiber), "ok")
          assert.strictEqual(calls, 2)
        })

      yield* retried(providerFailure(500, { "x-should-retry": "true" }))
      yield* retried(providerFailure(529))
      yield* retried(networkFailure({ delivery: "not-sent" }))
      yield* retried(networkFailure({ code: "ENOTFOUND" }))
    }),
  )
})
