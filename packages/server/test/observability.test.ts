import { assert, describe, it } from "@effect/vitest"
import { Observability } from "@vibest/server/observability"
import { ConfigProvider, Effect, Layer, Logger, Metric } from "effect"

const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 10 }))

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
      }).pipe(
        Effect.provide(
          Observability.layer.pipe(
            Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ VIBEST_SLOW_SPAN: "0 millis" }))),
          ),
        ),
        Effect.provide(Logger.layer([Logger.make((entry) => void logs.push(entry.message))])),
        Effect.provideService(Metric.MetricRegistry, new Map()),
      )

      const warnings = logs.filter((message) => Array.isArray(message) && message[0] === "slow span")
      assert.strictEqual(warnings.length, 2)
      assert.notInclude(JSON.stringify(warnings), "secret payload")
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
