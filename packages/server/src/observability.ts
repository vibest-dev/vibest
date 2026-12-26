import { walkTrace } from "@vibest/util/walk-trace"
import { Cause, Duration, Effect, Exit, Fiber, Layer, Metric, Predicate, Queue, Stream, Tracer } from "effect"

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

class ObservedSpan extends Tracer.NativeSpan {
  constructor(
    options: SpanOptions,
    private readonly ended: Queue.Queue<Ended, Cause.Done>,
  ) {
    super(options)
  }

  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>) {
    if (endTime - this.startTime > 2_000_000n)
      walkTrace(`span ${this.name}`, Date.now() - Number((endTime - this.startTime) / 1_000_000n))

    if (Predicate.isTagged(this.status, "Started"))
      Queue.offerUnsafe(this.ended, {
        name: this.name,
        traceId: this.traceId,
        duration: Duration.nanos(endTime - this.startTime),
        outcome: outcomeOf(exit),
      })

    super.end(endTime, exit)
  }
}

const record = (slow: Duration.Duration) => (span: Ended) =>
  Effect.gen(function* () {
    yield* Metric.update(Metric.withAttributes(spanDuration, { span: span.name, outcome: span.outcome }), span.duration)

    if (Duration.isGreaterThanOrEqualTo(span.duration, slow))
      yield* Effect.logWarning("slow span", {
        span: span.name,
        "trace.id": span.traceId,
        ms: Duration.toMillis(span.duration),
        outcome: span.outcome,
      })
  })

export const layerWith = (slow: Duration.Duration) =>
  Layer.effect(
    Tracer.Tracer,
    Effect.gen(function* () {
      const ended = yield* Queue.unbounded<Ended, Cause.Done>()
      const recorder = yield* Stream.fromQueue(ended).pipe(Stream.runForEach(record(slow)), Effect.forkScoped)

      yield* Effect.addFinalizer(() =>
        Queue.end(ended).pipe(
          Effect.andThen(Fiber.join(recorder)),
          Effect.andThen(Metric.snapshot),
          Effect.flatMap((snapshots) => Effect.log("vibestd metrics", summary(snapshots))),
        ),
      )

      return Tracer.make({ span: (options) => new ObservedSpan(options, ended) })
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
