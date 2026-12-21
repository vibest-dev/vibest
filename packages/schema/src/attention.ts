import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { ephemeral } from "./event.ts"
import { generatedId, ProjectId } from "./id.ts"
import { Issue } from "./issue.ts"
import { Id as SessionId } from "./session-id.ts"

export * as Attention from "./attention.ts"

export const ID = Schema.String.check(Schema.isPattern(generatedId("att"))).pipe(
  Schema.brand("Attention.ID"),
  Schema.annotate({ identifier: "AttentionId" }),
)

export type ID = typeof ID.Type

export const ResolveReason = Schema.Literals([
  "replied",
  "issue_closed",
  "session_archived",
  "dismissed",
  "withdrawn",
]).annotate({ identifier: "AttentionResolveReason" })

export type ResolveReason = typeof ResolveReason.Type

export const UI = Schema.Struct({
  type: Schema.Literal("a2ui"),
  source: Schema.String.annotate({ description: "The ui as A2UI Express, as the agent wrote it" }),
}).annotate({
  identifier: "AttentionUi",
  description: 'JSON {"type":"a2ui","source":"<source>"}: the A2UI Express the agent wrote',
})

export type UI = typeof UI.Type

export const Messages = Schema.Struct({
  type: Schema.Literal("a2ui"),
  messages: Schema.Array(Schema.Json).annotate({ description: "The A2UI v1.0 messages the ui compiles to" }),
}).annotate({ identifier: "AttentionUiMessages" })

export type Messages = typeof Messages.Type

export const Info = Schema.Struct({
  attentionId: ID,
  projectId: ProjectId,
  sessionId: Schema.NullOr(SessionId),
  issueId: Schema.NullOr(Issue.ID),
  summary: Schema.NonEmptyString,
  ui: Schema.NullOr(UI),
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  resolvedAt: Schema.NullOr(Schema.Number),
}).annotate({ identifier: "AttentionInfo" })

export type Info = typeof Info.Type

export const Event = {
  Updated: ephemeral({ type: "attention.updated", schema: { attention: Info } }),
}

export const OpenInput = Schema.Struct({
  summary: Schema.String.annotate({ description: "What the user needs to decide or do" }),
  issueId: Schema.optionalKey(
    Schema.String.annotate({
      description: "The issue it is about: its number (1 or I-1) or id (iss_…)",
    }),
  ),
  ui: Schema.optionalKey(UI),
}).annotate({ identifier: "AttentionOpenInput" })

export type OpenInput = typeof OpenInput.Type

export const ResolveInput = Schema.Struct({
  attentionId: Schema.optionalKey(
    Schema.String.annotate({
      description: "An attention item id (att_…), or a unique prefix of one",
    }),
  ),
  all: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "Every open item of this project",
    }),
  ),
  message: Schema.optionalKey(
    Schema.String.annotate({
      description: "The answer: it goes to the item's session as the caller's message (one item)",
    }),
  ),
}).annotate({ identifier: "AttentionResolveInput" })

export type ResolveInput = typeof ResolveInput.Type

export class AttentionNotFound extends GuidedError<AttentionNotFound>()(
  "AttentionNotFound",
  { attentionId: Schema.String },
  404,
  (e) => ({
    message: `no attention item ${e.attentionId} in this project`,
    action: "Run `vibest attention ls` and use a listed id.",
  }),
) {}

export class AmbiguousAttention extends GuidedError<AmbiguousAttention>()(
  "AmbiguousAttention",
  { prefix: Schema.String, matches: Schema.Array(Schema.String) },
  409,
  (e) => ({
    message: `${e.prefix} matches ${e.matches.join(", ")}`,
    action: "Retry with more characters of the attention id.",
  }),
) {}

export class InvalidAttention extends GuidedError<InvalidAttention>()(
  "InvalidAttention",
  { message: Schema.String },
  422,
  () => ({ action: "Fix the input as the message says and retry; nothing was recorded." }),
) {}
