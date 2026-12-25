import { Schema } from "effect"

import { CodeFile } from "./codemode.ts"
import { GuidedError } from "./error.ts"
import { Id as SessionId } from "./session-id.ts"

export * as Workflow from "./workflow.ts"

export const Status = Schema.Literals(["running", "completed", "failed", "stopped"]).annotate({
  identifier: "WorkflowStatus",
})

export type Status = typeof Status.Type

export const Step = Schema.Struct({
  workflowStepId: Schema.String,
  sessionId: Schema.optionalKey(SessionId),
  title: Schema.optionalKey(Schema.String).annotate({ description: "The title of the agent" }),
  task: Schema.optionalKey(Schema.String).annotate({ description: "The first line of the task" }),
  status: Status,
  output: Schema.optionalKey(Schema.Json),
  error: Schema.optionalKey(Schema.String),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
}).annotate({ identifier: "WorkflowStep" })

export type Step = typeof Step.Type

export const Run = Schema.Struct({
  workflowRunId: Schema.String,
  creatorSessionId: SessionId,
  title: Schema.NullOr(Schema.String).annotate({ description: "The first line of the script when it is a comment" }),
  status: Status,
  output: Schema.optionalKey(Schema.Json),
  error: Schema.optionalKey(Schema.String),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  steps: Schema.Array(Step).annotate({ description: "In the order in which they began" }),
}).annotate({ identifier: "WorkflowRun" })

export type Run = typeof Run.Type

export const RunInput = Schema.Struct({
  codeFile: CodeFile,
}).annotate({ identifier: "WorkflowRunInput" })

export type RunInput = typeof RunInput.Type

export const SubmitInput = Schema.Struct({
  output: Schema.String.annotate({
    description: "The output as text: JSON when the step has a JSON Schema",
  }),
}).annotate({ identifier: "WorkflowSubmitInput" })

export type SubmitInput = typeof SubmitInput.Type

export class InvalidWorkflowOutput extends GuidedError<InvalidWorkflowOutput>()(
  "InvalidWorkflowOutput",
  { message: Schema.String },
  422,
  () => ({ action: "Correct it and submit it again; nothing was stored." }),
) {}

export class NoOpenWorkflowStep extends GuidedError<NoOpenWorkflowStep>()("NoOpenWorkflowStep", {}, 409, () => ({
  message: "No step of a workflow is open in this session",
  action: "An output that was accepted is stored and cannot be changed; end your turn.",
})) {}

export class InvalidWorkflow extends GuidedError<InvalidWorkflow>()(
  "InvalidWorkflow",
  { codeFile: Schema.String, message: Schema.String },
  422,
  (e) => ({ action: `Correct ${e.codeFile} and run it again; nothing was started.` }),
) {}

export class WorkflowRunNotFound extends GuidedError<WorkflowRunNotFound>()(
  "WorkflowRunNotFound",
  { workflowRunId: Schema.String },
  404,
  (e) => ({
    message: `Workflow run not found: ${e.workflowRunId}`,
    action: "Use the id that vibest workflow run printed.",
  }),
) {}
