import { MachineName, SessionId } from "@vibest/schema/id"
import { MachineKind, MachineNote, RuntimeThere } from "@vibest/schema/machine"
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

export const MachineAddBody = Schema.Struct({ name: MachineName, target: Schema.String })

export const AttentionReplyBody = Schema.Struct({
  message: Schema.String.annotate({ description: "The reply text; - reads it from stdin" }),
})

export const RemoteHelloSuccess = Schema.Struct({
  machineId: Schema.String,
  name: Schema.String,
  version: Schema.String,
  kind: Schema.optional(MachineKind),
  runtimes: Schema.optional(Schema.Array(RuntimeThere)),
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

export const MachineAddSuccess = Schema.Struct({
  name: MachineName,
  machineId: Schema.String,
  vibestd: Schema.String,
  version: Schema.String,
  kind: Schema.optional(MachineKind),
  notes: Schema.Array(MachineNote),
})
