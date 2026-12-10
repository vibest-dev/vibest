import { Automation } from "@vibest/core/automation"
import { archived } from "@vibest/core/database/rows"
import { SessionStore } from "@vibest/core/session/store"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller } from "@vibest/protocol/middleware"
import { Automation as AutomationSchema } from "@vibest/schema/automation"
import { pageOf, pageReply, pageRequest } from "@vibest/schema/page"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const AutomationHandler = HttpApiBuilder.group(VibestApi, "server.automation", (handlers) =>
  Effect.gen(function* () {
    const automation = yield* Automation.Service
    const checks = yield* CallerChecks.Service
    const sessionStore = yield* SessionStore.Service

    const creatorOnly = (
      method:
        | "automation.pause"
        | "automation.resume"
        | "automation.update"
        | "automation.remove"
        | "automation.runNow",
      id: string,
    ) =>
      Effect.gen(function* () {
        const caller = CallerChecks.callingSession(yield* Caller)
        const info = yield* automation.get(id)

        if (caller === undefined || info.sessionId === caller.sessionId) return info.id

        const creator = info.sessionId === undefined ? undefined : yield* sessionStore.getSession(info.sessionId)
        const reachable = creator !== undefined && !archived(creator)

        if (!reachable && info.projectId === caller.projectId) return info.id

        return yield* new Forbidden({
          method,
          message: !reachable
            ? `${method} ${info.id}: the automation belongs to project ${info.projectId}; only its sessions or the user change it`
            : `${method} ${info.id}: only the session that created it (${creator.id}) or the user changes this automation; ask that session`,
        })
      })

    return handlers
      .handle("automation.create", ({ payload }) =>
        Effect.gen(function* () {
          const caller = CallerChecks.callingSession(yield* Caller)

          if (caller !== undefined && !caller.here)
            return yield* new Forbidden({
              method: "automation.create",
              message: `session ${caller.sessionId} runs on another machine; it creates its automations there`,
            })
          const project = yield* checks.project("automation.create")

          if (caller === undefined) return yield* automation.create({ ...payload, projectId: project.id })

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
      .handle("automation.get", ({ params }) => automation.get(params.automationId))
      .handle("automation.pause", ({ params }) =>
        creatorOnly("automation.pause", params.automationId).pipe(Effect.flatMap(automation.pause)),
      )
      .handle("automation.resume", ({ params }) =>
        creatorOnly("automation.resume", params.automationId).pipe(Effect.flatMap(automation.resume)),
      )
      .handle("automation.update", ({ params, payload }) =>
        creatorOnly("automation.update", params.automationId).pipe(
          Effect.flatMap((id) => automation.update(id, payload)),
        ),
      )
      .handle("automation.remove", ({ params }) =>
        creatorOnly("automation.remove", params.automationId).pipe(Effect.flatMap(automation.remove)),
      )
      .handle("automation.tick", () => automation.tick)
      .handle("automation.runNow", ({ params }) =>
        creatorOnly("automation.runNow", params.automationId).pipe(Effect.flatMap(automation.runNow)),
      )
  }),
)
