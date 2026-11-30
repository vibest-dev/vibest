import { Schema } from "effect"

import { ProjectId, SessionId } from "./id.ts"
import { Task } from "./task.ts"

export * as Attention from "./attention.ts"

const optional = <S extends Schema.Top>(schema: S) => Schema.optionalKey(schema)

export const ID = Schema.String.check(Schema.isStartingWith("att_")).pipe(
  Schema.brand("Attention.ID"),
  Schema.annotate({ identifier: "AttentionId" }),
)

export type ID = typeof ID.Type

export const ResolveReason = Schema.Literals([
  "replied",
  "task_closed",
  "session_archived",
  "dismissed",
  "withdrawn",
]).annotate({ identifier: "AttentionResolveReason" })

export type ResolveReason = typeof ResolveReason.Type

export const Info = Schema.Struct({
  id: ID,
  projectId: ProjectId,
  sessionId: Schema.NullOr(SessionId),
  taskId: Schema.NullOr(Task.ID),
  summary: Schema.NonEmptyString,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  resolvedAt: Schema.NullOr(Schema.Number),
}).annotate({ identifier: "AttentionInfo" })

export type Info = typeof Info.Type

export const OpenInput = Schema.Struct({
  summary: Schema.String,
  task: optional(Schema.String),
}).annotate({ identifier: "AttentionOpenInput" })

export type OpenInput = typeof OpenInput.Type

export const ResolveInput = Schema.Struct({
  id: optional(Schema.String),
  all: optional(Schema.Boolean),
}).annotate({ identifier: "AttentionResolveInput" })

export type ResolveInput = typeof ResolveInput.Type

export class NoSuchAttention extends Schema.TaggedError<NoSuchAttention>()(
  "NoSuchAttention",
  { ref: Schema.String },
  { httpApiStatus: 404 },
) {
  override get message() {
    return `no attention item ${this.ref} in this project`
  }
}

export class AmbiguousAttention extends Schema.TaggedError<AmbiguousAttention>()(
  "AmbiguousAttention",
  { prefix: Schema.String, matches: Schema.Array(Schema.String) },
  { httpApiStatus: 409 },
) {
  override get message() {
    return `${this.prefix} matches ${this.matches.join(", ")}; retry with more characters of the attention id`
  }
}

export class InvalidAttention extends Schema.TaggedError<InvalidAttention>()(
  "InvalidAttention",
  { message: Schema.String },
  { httpApiStatus: 422 },
) {}
