import type { AIError } from "@opencode/ai/effect"
import { Duration, Effect, Predicate, Schedule } from "effect"

export * as Retry from "./retry.ts"

const RETRY_AFTER_MAX = Duration.toMillis("15 minutes")
const ONE_SHOT_RETRIES = 3
const NOT_SENT_CODES = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"])

const retryAfter = (cause: AIError) => {
  if (Predicate.isTagged(cause.reason, "RateLimit") || Predicate.isTagged(cause.reason, "Provider"))
    return cause.reason.retryAfterMs === undefined ? undefined : Math.min(cause.reason.retryAfterMs, RETRY_AFTER_MAX)

  return undefined
}

const schedule = Schedule.exponential("2 seconds").pipe(
  Schedule.jittered,
  Schedule.setInputType<AIError>(),
  Schedule.modifyDelay(({ input, duration: delay }) => {
    const minimum = retryAfter(input)
    const duration = minimum === undefined ? delay : Duration.max(delay, Duration.millis(minimum))

    return Effect.succeed(Duration.millis(Math.ceil(Duration.toMillis(duration))))
  }),
)

const notRun = (error: AIError) => {
  const reason = error.reason

  const hint =
    reason.http !== undefined && reason.http.status >= 400 ? reason.http.headers["x-should-retry"] : undefined

  if (hint === "true" || hint === "false") return hint === "true"

  if (Predicate.isTagged(reason, "RateLimit")) return true

  if (Predicate.isTagged(reason, "Provider")) return reason.http?.status === 503 || reason.http?.status === 529

  if (Predicate.isTagged(reason, "Network"))
    return reason.delivery === "not-sent" || (reason.code !== undefined && NOT_SENT_CODES.has(reason.code))

  return false
}

export const retryOneShot = <A, R>(effect: Effect.Effect<A, AIError, R>) =>
  Effect.retry(effect, { schedule, while: notRun, times: ONE_SHOT_RETRIES })
