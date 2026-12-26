import { readCodeFile } from "@vibest/core/codemode/code-file"
import { SessionStore } from "@vibest/core/session/store"
import { Workflow, WorkflowEngine } from "@vibest/core/workflow"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { AgentCaller, Caller } from "@vibest/protocol/middleware"
import { pageReply, pageRequest } from "@vibest/schema/page"
import { NoCallingSession } from "@vibest/schema/session"
import { Effect, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import * as CallerChecks from "./caller.ts"

export const WorkflowHandler = HttpApiBuilder.group(VibestApi, "server.workflow", (handlers) =>
  Effect.gen(function* () {
    const workflow = yield* Workflow.Service
    const engine = yield* WorkflowEngine.Service
    const checks = yield* CallerChecks.Service
    const sessionStore = yield* SessionStore.Service

    return handlers
      .handle("experimental.workflow.run", ({ payload: { codeFile } }) =>
        Effect.gen(function* () {
          const caller = yield* Caller

          if (!Predicate.isTagged(caller, "Session"))
            return yield* new NoCallingSession({
              message: "vibest workflow run is run by an agent in a session, and this caller is not one",
            })
          const code = yield* readCodeFile(caller.projectId, caller.sessionId, codeFile)

          return yield* engine.run(caller.sessionId, codeFile, code)
        }),
      )
      .handle("experimental.workflow.list", ({ query: { sessionId, limit, cursor } }) =>
        Effect.gen(function* () {
          const caller = yield* Caller
          const own = Predicate.isTagged(caller, "Session") ? caller.sessionId : undefined
          const given = sessionId ?? own

          if (given === undefined)
            return yield* new NoCallingSession({
              message: "vibest workflow ls without --session lists the calling session's runs; this caller is none",
              action: "Run `vibest workflow ls --session <id>`.",
            })
          const page = yield* pageRequest({ limit, cursor })
          const creator = yield* sessionStore.resolveSession(given)
          yield* checks.sessionInOwnProject("workflow.list", creator)

          return pageReply(yield* engine.list(creator, page))
        }),
      )
      .handle("experimental.workflow.get", ({ params }) =>
        Effect.gen(function* () {
          const run = yield* engine.get(params.workflowRunId)
          yield* checks.inOwnProject("workflow.get", yield* sessionStore.projectOfSession(run.creatorSessionId))

          return run
        }),
      )
      .handle("experimental.workflow.stop", ({ params }) =>
        Effect.gen(function* () {
          const run = yield* engine.get(params.workflowRunId)
          const caller = CallerChecks.callingSession(yield* Caller)

          if (caller !== undefined && !(caller.here && caller.sessionId === run.creatorSessionId))
            return yield* new Forbidden({
              method: "workflow.stop",
              message: `workflow.stop: ${run.workflowRunId} was started by another session; a session stops only its own runs`,
              action: "Ask the user to stop it; nothing was done.",
            })

          return yield* engine.stop(run.workflowRunId, yield* checks.actor)
        }),
      )
      .handle("experimental.workflow.submit", ({ payload }) =>
        Effect.gen(function* () {
          const { sessionId } = yield* AgentCaller

          yield* workflow.submit(sessionId, payload.output)
        }),
      )
  }),
)
