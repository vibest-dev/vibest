import { MachineName, ProjectId, SessionId } from "@vibest/schema/id"
import { LocalPath } from "@vibest/schema/local-path"
import { MachineKind, MachineNote, RuntimeThere } from "@vibest/schema/machine"
import { Routing } from "@vibest/schema/plugin"
import { Attachments } from "@vibest/schema/session"
import { SessionStart } from "@vibest/schema/session-event"
import { TerminalTarget } from "@vibest/schema/terminal"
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

export const LaunchSuccess = Schema.Struct({
  sessionId: SessionId,
  projectId: ProjectId,
  runtime: Schema.String,
  terminal: TerminalTarget,
  place: Schema.String,
  attach: Schema.NullOr(Schema.Array(Schema.String)),
  routingSummary: Schema.optional(Schema.String),
})

export const ProjectAddBody = Schema.Struct({ directory: LocalPath })

export const ProjectArchiveBody = Schema.Struct({ force: Schema.optional(Schema.Boolean) })

export const MachineAddBody = Schema.Struct({ name: MachineName, target: Schema.String })

export const AttentionReplyBody = Schema.Struct({
  message: Schema.String.annotate({ description: "The reply text; - reads it from stdin" }),
})

export const AttachSuccess = Schema.Struct({
  projectId: ProjectId,
  directory: Schema.String,
  hasRoot: Schema.Boolean,
  place: Schema.Union([
    Schema.Struct({
      type: Schema.Literal("terminal"),
      runtime: Schema.String,
      terminal: TerminalTarget,
    }),
    Schema.Struct({
      type: Schema.Literal("launch"),
      runtime: Schema.String,
    }),
  ]),
  running: Schema.NullOr(
    Schema.Struct({
      sessionId: SessionId,
      harness: Schema.String,
      place: Schema.String,
      runtime: Schema.String,
      target: TerminalTarget,
    }),
  ),
})

export const ClaimSuccess = Schema.Struct({
  sessionId: SessionId,
  harnessSessionId: Schema.NullOr(Schema.String),
  projectId: ProjectId,
  runtime: Schema.optional(Schema.String),
  routingSummary: Schema.optional(Schema.String),
  command: Schema.Struct({
    file: Schema.String,
    args: Schema.Array(Schema.String),
    env: Schema.Record(Schema.String, Schema.String),
  }),
})

export const ProjectCreateSuccess = Schema.Struct({
  directory: Schema.String,
  folders: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      source: Schema.String,
      path: Schema.String,
      branch: Schema.String,
      url: Schema.optional(Schema.String),
      uncommitted: Schema.Array(Schema.String),
    }),
  ),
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
