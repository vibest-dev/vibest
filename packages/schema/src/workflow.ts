import { Schema } from "effect"

import { GuidedError } from "./error.ts"

export * as Workflow from "./workflow.ts"

export const Status = Schema.Literals(["running", "completed", "failed", "stopped"]).annotate({
  identifier: "WorkflowStatus",
})

export type Status = typeof Status.Type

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
