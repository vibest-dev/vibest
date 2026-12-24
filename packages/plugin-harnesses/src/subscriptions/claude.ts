import type { SubscriptionAccount, SubscriptionLimit } from "@vibest/schema/subscription"
import { Effect, Option, Predicate, Schema } from "effect"

import { parseJson, record, runCli, type Spawner } from "./index.ts"

export const claudeAccount = (status: Schema.Json | undefined): SubscriptionAccount => {
  const s = record(status)

  if (s?.loggedIn !== true) return { type: "none" }

  if (s.authMethod !== "claude.ai") return { type: "api_key" }

  return Predicate.isString(s.subscriptionType)
    ? { type: "subscription", plan: s.subscriptionType }
    : { type: "subscription" }
}

const WINDOWS = new Map([
  ["five_hour", "5h"],
  ["seven_day", "7d"],
])

const decodeRateLimits = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.Struct({ kind: Schema.String, percentUsed: Schema.Finite, resetsAt: Schema.optional(Schema.String) }),
  ),
)

export const claudeLimits = (rateLimits: Schema.Json | undefined): ReadonlyArray<SubscriptionLimit> =>
  (Option.getOrUndefined(decodeRateLimits(rateLimits)) ?? []).map(
    ({ kind, percentUsed, resetsAt }): SubscriptionLimit => {
      const resetAt = Date.parse(resetsAt ?? "")

      return {
        window: WINDOWS.get(kind) ?? kind,
        percent: percentUsed,
        status: percentUsed >= 100 ? "limited" : "available",
        resetAt: Number.isNaN(resetAt) ? null : resetAt,
      }
    },
  )

export const claudeSubscription = (spawner: Spawner) => (home: string) =>
  Effect.gen(function* () {
    const status = parseJson(yield* runCli(spawner, "claude", ["auth", "status", "--json"], home))

    if (status === undefined) return [{ provider: "", error: "claude auth status failed" }]

    const account = claudeAccount(status)

    return [{ provider: "", account, ...(account.type !== "subscription" && { limits: [] }) }]
  })
