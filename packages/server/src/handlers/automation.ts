import { Automation } from "@vibest/core/automation"
import { VibestApi } from "@vibest/protocol/api"
import { Caller } from "@vibest/protocol/middleware"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const AutomationHandler = HttpApiBuilder.group(VibestApi, "server.automation", (handlers) =>
  Effect.gen(function* () {
    const automation = yield* Automation.Service
    const checks = yield* CallerChecks.Service

    return handlers
      .handle("automation.create", ({ payload }) =>
        Effect.gen(function* () {
          const caller = yield* Caller

          if (Predicate.isTagged(caller, "Session")) {
            if (payload.trigger.type === "event") {
              yield* checks.requireMcpServer("automation.create", payload.trigger.server)
            }

            return yield* automation.create({
              ...payload,
              sessionId: caller.sessionId,
              projectId: caller.projectId,
            })
          }

          const project = Predicate.isTagged(caller, "Cli")
            ? yield* checks
                .resolveAt(caller.repositoryRoot)
                .pipe(Effect.catchTag("NotInRepository", () => Effect.succeed(undefined)))
            : undefined

          return yield* automation.create(project === undefined ? payload : { ...payload, projectId: project.id })
        }),
      )
      .handle("automation.list", ({ query }) =>
        automation.list({
          ...(query.projectId !== undefined && { projectId: query.projectId }),
          ...(query.sessionId !== undefined && { sessionId: query.sessionId }),
          ...(query.status !== undefined && { status: query.status }),
        }),
      )
      .handle("automation.get", ({ params }) => automation.get(params.id))
      .handle("automation.pause", ({ params }) => automation.pause(params.id))
      .handle("automation.resume", ({ params }) => automation.resume(params.id))
      .handle("automation.update", ({ params, payload }) => automation.update(params.id, payload))
      .handle("automation.remove", ({ params }) => automation.remove(params.id))
      .handle("automation.tick", () => automation.tick)
      .handle("automation.runNow", ({ params }) => automation.runNow(params.id))
  }),
)
