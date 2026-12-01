import { assert, describe, it } from "@effect/vitest"
import { Observability } from "@vibest/server/observability"
import { ConfigProvider, Effect, Layer, Logger, Metric } from "effect"

const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 10 }))

const observed =
  (slow: string, logs: Array<unknown>) =>
  <A, E>(effect: Effect.Effect<A, E>) =>
    effect.pipe(
      Effect.provide(
        Observability.layer.pipe(
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ VIBEST_SLOW_SPAN: slow }))),
        ),
      ),
      Effect.provide(Logger.layer([Logger.make((entry) => void logs.push(entry.message))])),
      Effect.provideService(Metric.MetricRegistry, new Map()),
    )

describe("Observability", () => {
  it.effect("records each ended span and warns once it reaches the slow threshold", () =>
    Effect.gen(function* () {
      const logs: Array<unknown> = []

      const work = Effect.fn("Test.work")(function* (fail: boolean) {
        if (fail) return yield* Effect.fail("secret payload")
      })

      yield* Effect.gen(function* () {
        yield* work(false)
        yield* Effect.ignore(work(true))
        yield* settle

        const metrics = Observability.summary(yield* Metric.snapshot)
        assert.deepInclude(
          Object.keys(metrics),
          "vibest_span_duration{time_unit=milliseconds,span=Test.work,outcome=success}",
        )
        assert.deepInclude(
          Object.keys(metrics),
          "vibest_span_duration{time_unit=milliseconds,span=Test.work,outcome=failure}",
        )
      }).pipe(observed("0 millis", logs))

      const warnings = logs.filter((message) => Array.isArray(message) && message[0] === "slow span")
      assert.strictEqual(warnings.length, 2)
      assert.notInclude(JSON.stringify(warnings), "secret payload")
    }),
  )

  it.effect("drains every queued span into the summary logged when the layer closes", () =>
    Effect.gen(function* () {
      const logs: Array<unknown> = []
      const spans = 500

      yield* Effect.void.pipe(
        Effect.withSpan("Test.burst"),
        Effect.repeat({ times: spans - 1 }),
        observed("1 hour", logs),
      )

      const summaries = logs.flatMap((message) =>
        Array.isArray(message) && message[0] === "vibestd metrics" ? [message[1]] : [],
      )

      assert.strictEqual(summaries.length, 1)
      assert.strictEqual(
        summaries[0]["vibest_span_duration{time_unit=milliseconds,span=Test.burst,outcome=success}"].count,
        spans,
      )
    }),
  )

  it.effect("summarizes only metrics that recorded something", () =>
    Effect.gen(function* () {
      const events = Metric.frequency("test_events")
      yield* Metric.value(Metric.counter("test_unused"))
      yield* Metric.update(events, "session.created")
      yield* Metric.update(events, "session.created")

      assert.deepStrictEqual(Observability.summary(yield* Metric.snapshot), {
        test_events: { "session.created": 2 },
      })
    }).pipe(Effect.provideService(Metric.MetricRegistry, new Map())),
  )
})
