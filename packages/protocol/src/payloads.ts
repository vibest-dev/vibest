import { MachineName, SessionId } from "@vibest/schema/id"
import { MachineNote } from "@vibest/schema/machine"
import { Routing } from "@vibest/schema/plugin"
import { Attachments } from "@vibest/schema/session"
import { SessionStart } from "@vibest/schema/session-event"
import { Schema } from "effect"

export const RunSuccess = Schema.Struct({
  sessionId: SessionId,
  machine: Schema.optional(MachineName),
  harness: Schema.String,
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  routing: Routing,
  notes: Schema.optional(Schema.Array(MachineNote)),
})

export const HandoffSuccess = Schema.Struct({
  sessionId: SessionId,
  harness: Schema.String,
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  runtime: Schema.String,
  message: Schema.String,
})

export const AttentionReplyBody = Schema.Struct({
  message: Schema.String.annotate({ description: "The reply text; - reads it from stdin" }),
})

export const RemoteRun = Schema.Struct({
  agent: Schema.optional(Schema.String),
  title: Schema.String,
  harness: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  runtime: Schema.optional(Schema.String),
  start: SessionStart,
  prompt: Schema.String,
  files: Schema.optional(Attachments),
  requestId: Schema.String,
})

export type RemoteRun = typeof RemoteRun.Type
