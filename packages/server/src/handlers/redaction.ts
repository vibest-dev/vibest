import { Secret } from "@vibest/core/secret/secret"
import { Caller } from "@vibest/protocol/middleware"
import { Effect, Predicate } from "effect"

export const agentRedaction = Effect.gen(function* () {
  const caller = yield* Caller
  const secrets = yield* Secret.Service

  return Predicate.isTagged(caller, "Session") || Predicate.isTagged(caller, "Remote") ? secrets.redactJson : undefined
})
