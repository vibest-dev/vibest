import {
  Cause,
  type Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Metric,
  Option,
  Predicate,
  Queue,
  Stream,
  Tracer,
} from "effect"

export * as Observability from "./observability.ts"

const spanDuration = Metric.timer("vibest_span_duration", { description: "Duration of ended Effect spans" })

type Outcome = "success" | "failure" | "interrupt"

interface Ended {
  readonly name: string
  readonly traceId: string
  readonly duration: Duration.Duration
  readonly outcome: Outcome
}

type SpanOptions = ConstructorParameters<typeof Tracer.NativeSpan>[0]

const outcomeOf = (exit: Exit.Exit<unknown, unknown>): Outcome =>
  Exit.isSuccess(exit) ? "success" : Cause.hasInterruptsOnly(exit.cause) ? "interrupt" : "failure"

interface Recorder {
  readonly record: (name: string, traceId: string, elapsed: bigint, outcome: Outcome) => void
}

class ObservedSpan extends Tracer.NativeSpan {
  constructor(
    options: SpanOptions,
    private readonly recorder: Recorder,
  ) {
    super(options)
  }

  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>) {
    if (Predicate.isTagged(this.status, "Started"))
      this.recorder.record(this.name, this.traceId, endTime - this.startTime, outcomeOf(exit))

    super.end(endTime, exit)
  }
}

const warnSlow = (span: Ended) =>
  Effect.logWarning("slow span", {
    span: span.name,
    "trace.id": span.traceId,
    ms: Duration.toMillis(span.duration),
    outcome: span.outcome,
  })

export const layerWith = (slow: Duration.Duration) =>
  Layer.effect(
    Tracer.Tracer,
    Effect.gen(function* () {
      const context: Context.Context<never> = yield* Effect.context<never>()
      const slowNanos = Option.getOrUndefined(Duration.toNanos(slow))
      const series = new Map<string, Metric.Metric<Duration.Duration, unknown>>()
      const slowSpans = yield* Queue.unbounded<Ended, Cause.Done>()
      const warner = yield* Stream.fromQueue(slowSpans).pipe(Stream.runForEach(warnSlow), Effect.forkScoped)

      const recorder: Recorder = {
        record: (name, traceId, elapsed, outcome) => {
          const key = `${name}\0${outcome}`
          let metric = series.get(key)

          if (metric === undefined) {
            metric = Metric.withAttributes(spanDuration, { span: name, outcome })
            series.set(key, metric)
          }

          const duration = Duration.nanos(elapsed)
          metric.updateUnsafe(duration, context)

          if (slowNanos !== undefined && elapsed >= slowNanos)
            Queue.offerUnsafe(slowSpans, { name, traceId, duration, outcome })
        },
      }

      yield* Effect.addFinalizer(() =>
        Queue.end(slowSpans).pipe(
          Effect.andThen(Fiber.join(warner)),
          Effect.andThen(Metric.snapshot),
          Effect.flatMap((snapshots) => Effect.log("vibestd metrics", summary(snapshots))),
        ),
      )

      return Tracer.make({ span: (options) => new ObservedSpan(options, recorder) })
    }),
  )

export const layer = layerWith(Duration.seconds(5))

const seriesName = (snapshot: Metric.Metric.Snapshot) =>
  snapshot.attributes === undefined
    ? snapshot.id
    : `${snapshot.id}{${Object.entries(snapshot.attributes)
        .map(([key, value]) => `${key}=${value}`)
        .join(",")}}`

const stateOf = (snapshot: Metric.Metric.Snapshot) => {
  switch (snapshot.type) {
    case "Counter":
      return Number(snapshot.state.count) === 0 ? undefined : Number(snapshot.state.count)
    case "Gauge":
      return Number(snapshot.state.value) === 0 ? undefined : Number(snapshot.state.value)
    case "Frequency":
      return snapshot.state.occurrences.size === 0 ? undefined : Object.fromEntries(snapshot.state.occurrences)
    case "Histogram":
    case "Summary":
      return snapshot.state.count === 0
        ? undefined
        : { count: snapshot.state.count, sum: snapshot.state.sum, max: snapshot.state.max }
  }
}

const SUMMARIZED_TIMINGS = 20

const timeSpent = (snapshot: Metric.Metric.Snapshot) =>
  snapshot.type === "Histogram" || snapshot.type === "Summary" ? snapshot.state.sum : undefined

const longestTimings = (snapshots: ReadonlyArray<Metric.Metric.Snapshot>) => {
  const timings = snapshots
    .filter((snapshot) => timeSpent(snapshot) !== undefined)
    .toSorted((a, b) => (timeSpent(b) ?? 0) - (timeSpent(a) ?? 0))
    .slice(0, SUMMARIZED_TIMINGS)

  return [...snapshots.filter((snapshot) => timeSpent(snapshot) === undefined), ...timings]
}

export const summary = (snapshots: ReadonlyArray<Metric.Metric.Snapshot>) =>
  Object.fromEntries(
    longestTimings(snapshots).flatMap((snapshot) => {
      const state = stateOf(snapshot)

      return state === undefined ? [] : [[seriesName(snapshot), state] as const]
    }),
  )
