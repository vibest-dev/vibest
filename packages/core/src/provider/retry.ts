import type { AIError } from "@opencode/ai/effect"
import { Clock, Duration, Effect, Predicate, Pull, Result, Schedule } from "effect"

export * as Retry from "./retry.ts"

interface Input {
  readonly cause: AIError
  readonly retry: boolean
}

const RETRY_AFTER_MAX = Duration.toMillis("15 minutes")

const retryAfter = (input: Input) => {
  if (Predicate.isTagged(input.cause.reason, "RateLimit") || Predicate.isTagged(input.cause.reason, "ProviderInternal"))
    return input.cause.reason.retryAfterMs === undefined
      ? undefined
      : Math.min(input.cause.reason.retryAfterMs, RETRY_AFTER_MAX)

  return undefined
}

const schedule = Schedule.max([
  Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced("10 seconds")]),
  Schedule.recurs(10),
]).pipe(
  Schedule.jittered,
  Schedule.setInputType<Input>(),
  Schedule.modifyDelay(({ input, duration: delay }) => {
    const minimum = retryAfter(input)
    const duration = minimum === undefined ? delay : Duration.max(delay, Duration.millis(minimum))

    return Effect.succeed(Duration.millis(Math.ceil(Duration.toMillis(duration))))
  }),
)

const UNREACHABLE_CODES = new Set(["ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "ENETDOWN"])
const UNREACHABLE_WINDOW = Duration.hours(1)
const UNREACHABLE_GAP_MAX = 30_000

const isUnreachable = (error: AIError) =>
  Predicate.isTagged(error.reason, "Transport") &&
  error.reason.code !== undefined &&
  UNREACHABLE_CODES.has(error.reason.code)

const unreachableSchedule = Schedule.max([
  Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced(Duration.millis(UNREACHABLE_GAP_MAX))]),
  Schedule.during(UNREACHABLE_WINDOW),
]).pipe(
  Schedule.jittered,
  Schedule.setInputType<Input>(),
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.millis(Math.min(Math.ceil(Duration.toMillis(duration)), UNREACHABLE_GAP_MAX))),
  ),
)

const MAX_TIMEOUT_RETRIES = 3

const policy = Effect.gen(function* () {
  const step = yield* Schedule.toStep(schedule)
  const unreachable = yield* Schedule.toStep(unreachableSchedule)
  const counts = { timeouts: 0 }

  return (input: Input) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis

      const next = yield* (input.retry && isUnreachable(input.cause) ? unreachable : step)(now, input).pipe(
        Pull.catchDone(() => Effect.succeed(undefined)),
      )

      if (!next) return undefined
      const [, duration] = next

      if (Predicate.isTagged(input.cause.reason, "Transport") && input.cause.reason.code === "Timeout")
        counts.timeouts++

      return {
        delay: Math.ceil(Duration.toMillis(duration)),
        retry: input.retry && counts.timeouts <= MAX_TIMEOUT_RETRIES,
      }
    })
})

const ONE_SHOT_RETRIES = 3
const NOT_SENT_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"])

const notRun = (error: AIError) => {
  if (error.retryHint !== undefined) return error.retryHint
  const reason = error.reason

  if (Predicate.isTagged(reason, "RateLimit")) return true

  if (Predicate.isTagged(reason, "ProviderInternal")) return reason.http?.status === 503 || reason.http?.status === 529

  if (Predicate.isTagged(reason, "Transport"))
    return reason.delivery === "not-sent" || (reason.code !== undefined && NOT_SENT_CODES.has(reason.code))

  return false
}

export const retryOneShot = <A, R>(effect: Effect.Effect<A, AIError, R>) =>
  Effect.gen(function* () {
    const decide = yield* policy
    const counts = { retries: 0 }

    while (true) {
      const result = yield* Effect.result(effect)

      if (Result.isSuccess(result)) return result.success
      const decision = yield* decide({ cause: result.failure, retry: notRun(result.failure) })

      if (!decision?.retry || counts.retries++ >= ONE_SHOT_RETRIES) return yield* result.failure
      yield* Effect.sleep(Duration.millis(decision.delay))
    }
  })
