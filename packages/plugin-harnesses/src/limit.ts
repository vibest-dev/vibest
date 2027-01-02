import { Harness } from "@vibest/plugin/builtin"
import { Effect, Predicate, type Schema } from "effect"

export type Limit = { readonly resetAt?: number | null }

export const NEVER_RESETS: Limit = { resetAt: null }

const PAID =
  /insufficient_quota|exceeded your current quota|insufficient (balance|credits)|out of (credits|budget)|available balance|prepaid balance|spend(ing)? (limit|cap)|workspace's usage limit/i

export const paid = (failure: string) => PAID.test(failure)

export const piLimit = (failure: string): Limit | undefined => {
  const limited = /^429\b|^[^:]*\(429\):|^server requested \d+s retry delay.*\b429\b/i.test(failure)

  if (paid(failure)) return limited || /usage limit|rate limit/i.test(failure) ? NEVER_RESETS : undefined

  return limited ? {} : undefined
}

export const claudeLimit = (failure: string): Limit | undefined =>
  /^You['’]ve hit your (weekly )?limit · resets /.test(failure) ? {} : undefined

export const agyLimit = (failure: string): Limit | undefined => {
  if (!/RESOURCE_EXHAUSTED|^Error 429\b|exhausted your quota/.test(failure)) return undefined

  return paid(failure) ? NEVER_RESETS : {}
}

export const vibeLimit = (failure: string): Limit | undefined => {
  if (!/'429 Too Many Requests'/.test(failure)) return undefined

  return paid(failure) ? NEVER_RESETS : {}
}

const CODEX_RESET =
  /[Tt]ry again at (?:([A-Z][a-z]{2} \d{1,2})[a-z]{2}, (\d{4}) )?(\d{1,2}:\d{2} [AP]M|\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC)/

const codexResetAt = (failure: string, now: number) => {
  const [, day, year, time] = CODEX_RESET.exec(failure) ?? []

  if (time === undefined) return undefined

  if (time.endsWith("UTC")) return Date.parse(time)
  const today = new Date(now)
  const date = day === undefined ? today.toDateString() : `${day} ${year}`

  return Date.parse(`${date} ${time}`)
}

export const codexLimit = (failure: string, now: number): Limit | undefined => {
  const limited = /^You['’](?:ve| have) hit your usage limit|last status: 429\b/.test(failure)

  if (paid(failure)) return NEVER_RESETS

  if (!limited) return undefined
  const resetAt = codexResetAt(failure, now)

  return resetAt === undefined ? {} : { resetAt }
}

export const kimiLimit = (failure: string, kind: Schema.Json | undefined): Limit | undefined => {
  if (kind !== "APIProviderRateLimitError") return undefined

  return paid(failure) ? NEVER_RESETS : {}
}

export const opencodeLimit = (failure: string, event: Schema.JsonObject): Limit | undefined => {
  const kind = failure.split(":", 1)[0]!

  if (/^provider\.(budget-limit|model-budget-limit|chatgpt-workspace-limit)$/.test(kind)) return NEVER_RESETS

  if (!/^provider\.(rate-limit|quota|free-limit|go-limit|chatgpt-limit)$/.test(kind)) return undefined

  if (paid(failure)) return NEVER_RESETS

  return Predicate.isNumber(event.resetAt) ? { resetAt: event.resetAt } : {}
}

export const kiloLimit = (failure: string, event: Schema.JsonObject): Limit | undefined => {
  if (event.status !== 429) return paid(failure) ? NEVER_RESETS : undefined

  return paid(failure) ? NEVER_RESETS : {}
}

export const limitedEnd =
  (
    classify: (failure: string, event: Schema.JsonObject) => Limit | undefined,
  ): NonNullable<Harness.HarnessDefinition["executionEnd"]> =>
  (event) =>
    Effect.map(Harness.hookExecutionEnd(event), (end) => {
      const limit = end?.failure === undefined ? undefined : classify(end.failure, event)

      return end && { ...end, ...(limit !== undefined && { limit }) }
    })
