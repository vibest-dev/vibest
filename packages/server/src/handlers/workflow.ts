import { Workflow } from "@vibest/core/workflow"
import { VibestApi } from "@vibest/protocol/api"
import { AgentCaller } from "@vibest/protocol/middleware"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

export const WorkflowHandler = HttpApiBuilder.group(VibestApi, "server.workflow", (handlers) =>
  Effect.gen(function* () {
    const workflow = yield* Workflow.Service

    return handlers.handle("experimental.workflow.submit", ({ payload }) =>
      Effect.gen(function* () {
        const { sessionId } = yield* AgentCaller

        yield* workflow.submit(sessionId, payload.output)
      }),
    )
  }),
)
