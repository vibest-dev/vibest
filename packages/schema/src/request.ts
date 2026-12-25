import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { ToolKind } from "./transcript.ts"

export * as Request from "./request.ts"

export const Option = Schema.Struct({
  optionId: Schema.String,
  label: Schema.String,
  effect: Schema.Literals(["allow", "allow_always", "deny"]).annotate({
    description: "allow_always also changes what the harness asks later; deny takes the person's words with it",
  }),
}).annotate({ identifier: "SessionRequestOption" })

export type Option = typeof Option.Type

const Facts = Schema.Array(Schema.String).annotate({
  description: "What a yes allows beyond the text shown, one plain line each: a client shows them all",
})

export const Permission = Schema.Struct({
  type: Schema.Literal("permission"),
  toolName: Schema.String,
  kind: ToolKind,
  title: Schema.String.annotate({ description: "One plain line, as in the transcript" }),
  detail: Schema.String.annotate({
    description:
      "What would run: the command, the patch of an edit or the content of a file to write, or the tool's whole input as JSON when they would not say all of it",
  }),
  facts: Facts,
  options: Schema.Array(Option),
}).annotate({ identifier: "SessionPermissionRequest" })

export const Question = Schema.Struct({
  question: Schema.String,
  header: Schema.optionalKey(Schema.String),
  options: Schema.Array(Schema.Struct({ label: Schema.String, description: Schema.optionalKey(Schema.String) })),
  multiple: Schema.Boolean,
  ownWords: Schema.optionalKey(Schema.Boolean).annotate({
    description: "false when only the options are an answer; absent, the person's own words are one too",
  }),
}).annotate({ identifier: "SessionRequestQuestion" })

export type Question = typeof Question.Type

export const Questions = Schema.Struct({
  type: Schema.Literal("question"),
  questions: Schema.Array(Question),
}).annotate({ identifier: "SessionQuestionRequest" })

export const Plan = Schema.Struct({
  type: Schema.Literal("plan"),
  plan: Schema.String.annotate({ description: "Markdown" }),
  facts: Facts,
  options: Schema.Array(Option),
}).annotate({ identifier: "SessionPlanRequest" })

export const Asked = Schema.Union([Permission, Questions, Plan]).annotate({ identifier: "SessionAsked" })

export type Asked = typeof Asked.Type

export const Info = Schema.Struct({
  requestId: Schema.String,
  subagent: Schema.optionalKey(Schema.String).annotate({
    description: "The harness's own subagent that asks, by its type; absent when the session itself asks",
  }),
  asked: Asked,
}).annotate({ identifier: "SessionRequest" })

export type Info = typeof Info.Type

export const Answer = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("option"),
    optionId: Schema.String,
    text: Schema.optional(Schema.String).annotate({
      description: "With a deny: what the agent should do instead. Without it the agent stops, as in its terminal",
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("choices"),
    choices: Schema.Array(Schema.Array(Schema.String)).annotate({
      description: "For each question the chosen labels, or the person's own words",
    }),
  }),
]).annotate({ identifier: "SessionRequestAnswer" })

export type Answer = typeof Answer.Type

export class RequestNotOpen extends GuidedError<RequestNotOpen>()(
  "RequestNotOpen",
  { sessionId: Schema.String, requestId: Schema.String },
  409,
  (e) => ({
    message: `request ${e.requestId} of ${e.sessionId} is not open, or does not offer this answer`,
    action: "Read the session's requests again; nothing was answered.",
    actionBy: "user",
  }),
) {}
