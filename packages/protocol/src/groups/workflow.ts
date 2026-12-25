import { Workflow } from "@vibest/schema/workflow"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/http-api"

import { described } from "../endpoint.ts"
import { Forbidden } from "../errors.ts"
import { AgentMiddleware, CallerMiddleware, ProtocolMiddleware } from "../middleware.ts"

const endpoints = HttpApiGroup.make("server.workflow").add(
  HttpApiEndpoint.post("experimental.workflow.submit", "/api/experimental/workflow/submit", {
    payload: Workflow.SubmitInput,
    success: HttpApiSchema.NoContent,
    error: [Forbidden, Workflow.InvalidWorkflowOutput, Workflow.NoOpenWorkflowStep],
  })
    .middleware(AgentMiddleware)
    .pipe(
      described("Submit the output of the caller's open step", "session", {
        here: "process",
        cli: {
          command: "workflow submit",
          output: "none",
          about:
            "Submit the output of your open step of a workflow. An output that does not fit is refused with its problems, so submit it again; an accepted one cannot be changed",
          args: ["output"],
          fields: {
            output: {
              help: "The output, as JSON when your task gives a JSON Schema, or - to read it from stdin",
              stdin: true,
              nonEmpty: false,
            },
          },
        },
      }),
    ),
)

export type WorkflowEndpoint = HttpApiGroup.Endpoints<typeof endpoints>

export const WorkflowGroup = endpoints
  .middleware(CallerMiddleware)
  .middleware(ProtocolMiddleware)
  .annotateMerge(
    OpenApi.annotations({
      title: "workflow",
      description: "Workflows, a script that gives tasks to agents: submit the output of a step",
    }),
  )
