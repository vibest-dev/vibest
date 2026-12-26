import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { ephemeral } from "./event.ts"
import { Id as SessionId } from "./session-id.ts"

export * as Permission from "./permission.ts"

export const Info = Schema.Struct({
  id: Schema.String,
  action: Schema.String.annotate({
    description:
      "What the agent wants to do: command, edit, read, search, web or agent, and for any other tool its name in the harness",
  }),
  title: Schema.String.annotate({ description: "One plain line, as the step has it in the conversation" }),
  detail: Schema.String.annotate({
    description:
      "What would run: the command, the patch of an edit or of a file to write, or the tool's whole input as JSON when they would not say all of it. A file to write whose old text cannot be read is its content alone, without the header of a patch",
  }),
  facts: Schema.Array(Schema.String).annotate({
    description: "What a yes allows beyond the text shown, one plain line each: a client shows them all",
  }),
  always: Schema.NullOr(Schema.String).annotate({
    description: "What always allows from now on, in the harness's words; null when it does not offer that",
  }),
  subagent: Schema.optionalKey(Schema.String).annotate({
    description: "The harness's own subagent that asks, by its type; absent when the session itself asks",
  }),
}).annotate({ identifier: "SessionPermission" })

export type Info = typeof Info.Type

export const Decision = Schema.Literals(["once", "always", "reject"]).annotate({
  identifier: "SessionPermissionDecision",
})

export type Decision = typeof Decision.Type

export const Reply = Schema.Struct({
  decision: Decision,
  message: Schema.optional(Schema.String).annotateKey({
    description: "With reject: what the agent should do instead. Without it the agent stops, as in its terminal",
  }),
}).annotate({ identifier: "SessionPermissionReply" })

export type Reply = typeof Reply.Type

export const Event = {
  Asked: ephemeral({ type: "permission.asked", schema: { sessionId: SessionId, permission: Info } }),
  Replied: ephemeral({
    type: "permission.replied",
    schema: {
      sessionId: SessionId,
      requestId: Schema.String,
      reply: Schema.optionalKey(Decision).annotateKey({
        description: "Absent when the harness's terminal answered, or the agent no longer asks",
      }),
    },
  }),
}

export class PermissionNotFound extends GuidedError<PermissionNotFound>()(
  "PermissionNotFound",
  { sessionId: Schema.String, requestId: Schema.String },
  404,
  (e) => ({
    message: `${e.sessionId} does not ask for permission ${e.requestId} now, or does not offer this answer`,
    action: "List the session's permissions again; nothing was answered.",
    actionBy: "user",
  }),
) {}
