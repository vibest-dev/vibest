import { Automation } from "@vibest/core/automation"
import { readCodeFile } from "@vibest/core/codemode/code-file"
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

    const ofCallerProject = (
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

        if (caller === undefined || caller.projectId === info.projectId) return info

        return yield* new Forbidden({
          method,
          message: `${method} ${info.automationId}: the automation belongs to project ${info.projectId}; only a session of that project or the user changes it`,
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

          const action =
            payload.action.type === "code"
              ? {
                  ...payload.action,
                  code: yield* readCodeFile(project.id, caller?.sessionId, payload.action.codeFile),
                }
              : payload.action

          if (caller === undefined)
            return yield* automation.create({
              ...payload,
              action,
              projectId: project.id,
              actor: AutomationSchema.actorFor(undefined),
            })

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
            action,
            actor: AutomationSchema.actorFor(caller.sessionId),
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
            ...(query.actorSessionId !== undefined && { actorSessionId: query.actorSessionId }),
            ...(query.status !== undefined && { status: query.status }),
            page,
          })

          return pageReply(pageOf(rows, page.limit, (info) => [info.createdAt, info.automationId]))
        }),
      )
      .handle("automation.get", ({ params }) => automation.get(params.automationId))
      .handle("automation.pause", ({ params }) =>
        ofCallerProject("automation.pause", params.automationId).pipe(
          Effect.flatMap((info) => automation.pause(info.automationId)),
        ),
      )
      .handle("automation.resume", ({ params }) =>
        ofCallerProject("automation.resume", params.automationId).pipe(
          Effect.flatMap((info) => automation.resume(info.automationId)),
        ),
      )
      .handle("automation.update", ({ params, payload }) =>
        Effect.gen(function* () {
          const info = yield* ofCallerProject("automation.update", params.automationId)
          const { codeFile, ...rest } = payload
          const caller = CallerChecks.callingSession(yield* Caller)

          const code =
            codeFile === undefined
              ? undefined
              : { codeFile, code: yield* readCodeFile(info.projectId, caller?.sessionId, codeFile) }

          return yield* automation.update(info.automationId, { ...rest, code })
        }),
      )
      .handle("automation.remove", ({ params }) =>
        ofCallerProject("automation.remove", params.automationId).pipe(
          Effect.flatMap((info) => automation.remove(info.automationId)),
        ),
      )
      .handle("automation.tick", () => automation.tick)
      .handle("automation.runNow", ({ params }) =>
        ofCallerProject("automation.runNow", params.automationId).pipe(
          Effect.flatMap((info) => automation.runNow(info.automationId)),
        ),
      )
  }),
)
