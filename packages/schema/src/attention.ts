import { Schema } from "effect"

import { GuidedError } from "./error.ts"
import { ProjectId, SessionId } from "./id.ts"
import { Issue } from "./issue.ts"

export * as Attention from "./attention.ts"

export const ID = Schema.String.check(Schema.isStartingWith("att_")).pipe(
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

export const Info = Schema.Struct({
  id: ID,
  projectId: ProjectId,
  sessionId: Schema.NullOr(SessionId),
  issueId: Schema.NullOr(Issue.ID),
  summary: Schema.NonEmptyString,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  resolvedAt: Schema.NullOr(Schema.Number),
}).annotate({ identifier: "AttentionInfo" })

export type Info = typeof Info.Type

export const OpenInput = Schema.Struct({
  summary: Schema.String,
  issue: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "AttentionOpenInput" })

export type OpenInput = typeof OpenInput.Type

export const ResolveInput = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  all: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "AttentionResolveInput" })

export type ResolveInput = typeof ResolveInput.Type

export class AttentionNotFound extends GuidedError<AttentionNotFound>()(
  "AttentionNotFound",
  { ref: Schema.String },
  404,
  (e) => ({
    message: `no attention item ${e.ref} in this project`,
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
