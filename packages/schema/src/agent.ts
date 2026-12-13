import { Schema } from "effect"

import { sessionSlot } from "./id.ts"

export * as Agent from "./agent.ts"

const ACCEPTED_NAME = /^[a-z][a-z0-9-]{0,31}$/u

export const Name = Schema.String.check(Schema.isPattern(ACCEPTED_NAME)).pipe(Schema.brand("Agent.Name"))

export type Name = typeof Name.Type

export const isAcceptedName = (value: string) => Schema.is(Name)(value)

export const Outdated = Schema.Struct({
  sessionId: sessionSlot(Schema.String),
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
