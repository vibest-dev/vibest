import { Automation } from "@vibest/core/automation"
import { SessionStore } from "@vibest/core/session/store"
import { VibestApi } from "@vibest/protocol/api"
import { Caller } from "@vibest/protocol/middleware"
import { Automation as AutomationSchema } from "@vibest/schema/automation"
import { pageOf, pageReply, pageRequest } from "@vibest/schema/page"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const AutomationHandler = HttpApiBuilder.group(VibestApi, "server.automation", (handlers) =>
  Effect.gen(function* () {
    const automation = yield* Automation.Service
    const checks = yield* CallerChecks.Service
    const sessionStore = yield* SessionStore.Service

    return handlers
      .handle("automation.create", ({ payload }) =>
        Effect.gen(function* () {
          const caller = yield* Caller
          const project = yield* checks.project("automation.create")

          if (!Predicate.isTagged(caller, "Session"))
            return yield* automation.create({ ...payload, projectId: project.id, directory: project.directory })

          if (payload.trigger.type === "event") {
            yield* checks.requireMcpServer("automation.create", payload.trigger.server)
          }

          const worktree = yield* sessionStore.sessionDirectory(caller.sessionId)

          if (!worktree)
            return yield* new AutomationSchema.InvalidError({
              message: `session ${caller.sessionId} records no worktree`,
            })

          return yield* automation.create({
            ...payload,
            sessionId: caller.sessionId,
            projectId: project.id,
            directory: worktree,
          })
        }),
      )
      .handle("automation.list", ({ query }) =>
        Effect.gen(function* () {
          const project = yield* checks.readProject("automation.list")
          const page = yield* pageRequest(query)

          const rows = yield* automation.list({
            ...(project !== undefined && { projectId: project.id }),
            ...(query.sessionId !== undefined && { sessionId: query.sessionId }),
            ...(query.status !== undefined && { status: query.status }),
            page,
          })

          return pageReply(pageOf(rows, page.limit, (info) => [info.createdAt, info.id]))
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
