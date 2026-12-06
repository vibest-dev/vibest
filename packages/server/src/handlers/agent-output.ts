import { Secret } from "@vibest/core/secret/secret"
import { Caller } from "@vibest/protocol/middleware"
import { Effect, Predicate } from "effect"

export const agentOutput = Effect.gen(function* () {
  const caller = yield* Caller
  const secrets = yield* Secret.Service
  const agent = Predicate.isTagged(caller, "Session") || Predicate.isTagged(caller, "Remote")

  return {
    redact: agent ? secrets.redactJson : undefined,
    projectId: Predicate.isTagged(caller, "Session") ? caller.projectId : undefined,
  }
})
