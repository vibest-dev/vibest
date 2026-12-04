import { AgentFrom } from "@vibest/schema/event"
import { MachineName, ProjectId, RequestId, SessionId } from "@vibest/schema/id"
import { MachineKind, MachineNote, RuntimeThere } from "@vibest/schema/machine"
import { Routing } from "@vibest/schema/plugin"
import { Handback, SessionStart } from "@vibest/schema/session-event"
import { SessionRef, TerminalTarget } from "@vibest/schema/terminal"
import { Schema } from "effect"

export const Attachments = Schema.optional(
  Schema.Array(Schema.Struct({ name: Schema.String, content: Schema.Uint8ArrayFromBase64 })),
)

export const RunPayload = Schema.Struct({
  name: Schema.optional(Schema.String),
  prompt: Schema.String,
  harness: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  env: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  agent: Schema.String,
  callerEnv: Schema.Record(Schema.String, Schema.String),
  runtimeSession: Schema.optional(Schema.String),
  share: Schema.optional(Schema.String),
  runtime: Schema.optional(Schema.String),
  request: Schema.optional(Schema.String),
  machine: Schema.optional(MachineName),
  project: Schema.optional(Schema.String),
  files: Attachments,
  from: Schema.optional(Schema.Array(SessionRef)),
  to: Schema.optional(Schema.Array(SessionRef)),
  with: Schema.optional(Schema.Array(SessionRef)),
  issue: Schema.optional(Schema.String),
})

export type RunPayload = typeof RunPayload.Type

export const RunSuccess = Schema.Struct({
  id: SessionId,
  machine: Schema.optional(MachineName),
  harness: Schema.String,
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  ...Routing.fields,
  notes: Schema.optional(Schema.Array(MachineNote)),
})

export const HandoffPayload = Schema.Struct({
  harness: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  machine: Schema.optional(MachineName),
})

export const HandoffSuccess = Schema.Struct({
  id: SessionId,
  harness: Schema.String,
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  runtime: Schema.String,
  message: Schema.String,
})

export const LaunchPayload = Schema.Struct({
  projectId: Schema.optional(Schema.String),
  sessionId: Schema.optional(Schema.String),
  fresh: Schema.optional(Schema.Boolean),
  move: Schema.optional(Schema.Boolean),
  harness: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
  agentNamed: Schema.optional(Schema.Boolean),
  focus: Schema.optional(Schema.Boolean),
  callerEnv: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  runtimeSession: Schema.optional(Schema.String),
  runtime: Schema.optional(Schema.String),
  machine: Schema.optional(MachineName),
})

export type LaunchPayload = typeof LaunchPayload.Type

export const LaunchSuccess = Schema.Struct({
  sessionId: SessionId,
  projectId: ProjectId,
  runtime: Schema.String,
  terminal: TerminalTarget,
  place: Schema.String,
  attach: Schema.NullOr(Schema.Array(Schema.String)),
  routing: Schema.optional(Schema.String),
})

export const SendBody = Schema.Struct({
  message: Schema.String,
  request: Schema.optional(RequestId),
  from: Schema.optional(AgentFrom),
  steer: Schema.optional(Schema.Boolean),
})

export type SendBody = typeof SendBody.Type

export const AttachPayload = Schema.Struct({
  callerEnv: Schema.Record(Schema.String, Schema.String),
  runtime: Schema.optional(Schema.String),
  sessionId: Schema.optional(Schema.String),
  fresh: Schema.optional(Schema.Boolean),
  detach: Schema.optional(Schema.Boolean),
  agent: Schema.optional(Schema.String),
  agentNamed: Schema.optional(Schema.Boolean),
})

export const AttachSuccess = Schema.Struct({
  projectId: ProjectId,
  directory: Schema.String,
  hasRoot: Schema.Boolean,
  place: Schema.Union([
    Schema.Struct({
      in: Schema.Literals(["terminal"]),
      runtime: Schema.String,
      terminal: TerminalTarget,
    }),
    Schema.Struct({
      in: Schema.Literals(["launch"]),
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

export const ClaimPayload = Schema.Struct({
  sessionId: Schema.optional(Schema.String),
  harness: Schema.optional(Schema.String),
  agent: Schema.String,
  agentNamed: Schema.optional(Schema.Boolean),
  fresh: Schema.Boolean,
  move: Schema.optional(Schema.Boolean),
  terminal: TerminalTarget,
  runtime: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  pid: Schema.optional(Schema.Number),
})

export const ClaimSuccess = Schema.Struct({
  sessionId: SessionId,
  harnessSessionId: Schema.NullOr(Schema.String),
  projectId: ProjectId,
  runtime: Schema.optional(Schema.String),
  routing: Schema.optional(Schema.String),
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
      origin: Schema.optional(Schema.String),
      uncommitted: Schema.Array(Schema.String),
    }),
  ),
})

export const RemoteHelloSuccess = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: Schema.String,
  kind: Schema.optional(MachineKind),
  runtimes: Schema.optional(Schema.Array(RuntimeThere)),
})

export const RemoteSessionSync = Schema.Struct({
  session: SessionId,
  agent: Schema.String,
  name: Schema.String,
  harness: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  runtime: Schema.optional(Schema.String),
  start: SessionStart,
  inputs: Schema.Array(Schema.Struct({ key: Schema.String, content: Schema.String })),
  files: Attachments,
  links: Schema.optional(Schema.Array(Schema.Struct({ session: SessionId, remote: Schema.String }))),
  handoff: Schema.optional(
    Schema.Struct({
      harness: Schema.optional(Schema.String),
      provider: Schema.optional(Schema.String),
      model: Schema.optional(Schema.String),
    }),
  ),
  wait: Schema.optional(Schema.Boolean),
  release: Schema.optional(Schema.Boolean),
  acked: Schema.optional(Schema.Array(Schema.String)),
  retired: Schema.optional(Schema.Boolean),
  archived: Schema.optional(Schema.Boolean),
})

export type RemoteSessionSync = typeof RemoteSessionSync.Type

export const RemoteSessionSyncSuccess = Schema.Struct({
  refused: Schema.optional(Schema.String),
  archived: Schema.optional(Schema.Boolean),
  handback: Schema.optional(Handback),
  kept: Schema.optional(Schema.String),
  choice: Schema.optional(
    Schema.Struct({
      harness: Schema.String,
      provider: Schema.optional(Schema.String),
      model: Schema.optional(Schema.String),
      ...Routing.fields,
    }),
  ),
})

export type RemoteSessionSyncSuccess = typeof RemoteSessionSyncSuccess.Type

export const MachineAddSuccess = Schema.Struct({
  name: MachineName,
  id: Schema.String,
  vibestd: Schema.String,
  version: Schema.String,
  kind: Schema.optional(MachineKind),
  notes: Schema.Array(MachineNote),
})
