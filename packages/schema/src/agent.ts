import { Schema } from "effect"

export * as Agent from "./agent.ts"

export const Outdated = Schema.Struct({
  sessionId: Schema.String,
  agent: Schema.String,
  harness: Schema.String,
  integration: Schema.NullOr(Schema.String),
  working: Schema.Boolean,
  blocked: Schema.NullOr(Schema.String),
}).annotate({ identifier: "AgentOutdated" })

export type Outdated = typeof Outdated.Type

export const RestartInput = Schema.Struct({
  sessionIds: Schema.Array(Schema.String),
  afterPid: Schema.optional(Schema.Number),
}).annotate({ identifier: "AgentRestartInput" })
