import { Schema, Struct } from "effect"

import { SessionEvent } from "./session-event.ts"
import { Session } from "./session.ts"
import { Subscription } from "./subscription.ts"

export * as PluginContext from "./plugin-context.ts"

export const IssueRef = Schema.Struct({ ref: Schema.String, title: Schema.String })

export type IssueRef = typeof IssueRef.Type

export const SessionCarrier = Schema.Struct({
  harness: Schema.String,
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
})

export type SessionCarrier = typeof SessionCarrier.Type

export const AgentChoice = Schema.Struct({
  directory: Schema.String,
  parentSessionId: Schema.UndefinedOr(Schema.String),
  prompt: Schema.String,
  files: Schema.Array(Schema.String),
  issues: Schema.optional(Schema.Array(IssueRef)),
  agent: Schema.UndefinedOr(Schema.String),
})

export const SessionStart = Schema.Struct({
  directory: Schema.String,
  parentSessionId: Schema.UndefinedOr(Schema.String),
  harnesses: Schema.Array(Session.HarnessInfo),
  subscriptions: Schema.Array(Subscription),
  agent: Schema.String,
  prompt: Schema.String,
  files: Schema.Array(Schema.String),
  harness: Schema.UndefinedOr(Schema.String),
  provider: Schema.UndefinedOr(Schema.String),
  model: Schema.UndefinedOr(Schema.String),
  machine: Schema.String,
  runtime: Schema.UndefinedOr(Schema.String),
  parentRuntime: Schema.UndefinedOr(Schema.String),
  issues: Schema.optional(Schema.Array(IssueRef)),
  handoff: Schema.optional(Schema.Struct({ from: SessionCarrier })),
})

export const ToolExecution = Schema.Struct({
  session: Schema.Struct({
    sessionId: Schema.String,
    agent: Schema.String,
    projectId: Schema.String,
    projectDir: Schema.String,
    directory: Schema.String,
  }),
  tool: Schema.String,
  input: Schema.JsonObject,
  cwd: Schema.String,
})

export const SendInput = Session.SendInput.mapFields((fields) => ({
  ...Struct.pick(fields, ["text"]),
  ...Struct.pick(SessionEvent.InboxEnqueued.data.fields, ["requestId"]),
}))

export type SendInput = typeof SendInput.Type

export const StopInput = Schema.Struct({ idleSinceAt: Schema.optional(Schema.Number) })

export type StopInput = typeof StopInput.Type
