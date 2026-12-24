import { Schema } from "effect"

import { Id as EnvironmentId } from "./environment-id.ts"
import { ProjectId } from "./id.ts"
import { Ref } from "./session-id.ts"

export * as Search from "./search.ts"

export const Speaker = Schema.Literals(["user", "agent", "session", "vibest"])

export type Speaker = typeof Speaker.Type

export const Hit = Schema.Struct({
  ...Ref.fields,
  title: Schema.String,
  projectId: ProjectId,
  projectDirectory: Schema.NullOr(Schema.String),
  messageId: Schema.String.annotate({ description: "The message of the session's transcript it was said in" }),
  saidBy: Speaker.annotate({ description: "The person, the session's own agent, another session or vibest" }),
  saidAt: Schema.Number,
  text: Schema.String.annotate({ description: "The lines around the found text" }),
}).annotate({ identifier: "SessionSearchHit" })

export type Hit = typeof Hit.Type

export const Unanswered = Schema.Struct({
  environmentId: EnvironmentId,
  name: Schema.String,
  message: Schema.String,
}).annotate({ identifier: "SessionSearchUnanswered" })

export type Unanswered = typeof Unanswered.Type
