import { SessionActor } from "@vibest/schema/event"
import { MachineName, ProjectId, RequestId, SessionId } from "@vibest/schema/id"
import { LocalPath } from "@vibest/schema/local-path"
import { MachineKind, MachineNote, RuntimeThere } from "@vibest/schema/machine"
import { Delivery } from "@vibest/schema/session"
import { SessionStart } from "@vibest/schema/session-event"
import { SessionRef, TerminalTarget } from "@vibest/schema/terminal"
import { Schema } from "effect"

import { RoutingOnWire } from "./schemas.ts"

export const Attachments = Schema.optional(
  Schema.Array(Schema.Struct({ name: Schema.String, content: Schema.Uint8ArrayFromBase64 })),
)

export const RunPayload = Schema.Struct({
  title: Schema.optional(Schema.String),
  prompt: Schema.String,
  harness: Schema.optional(Schema.String),
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  env: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  agent: Schema.optional(Schema.String),
  callerEnv: Schema.Record(Schema.String, Schema.String),
  runtimeSessionId: Schema.optional(Schema.String),
  worktreeSessionId: Schema.optional(Schema.String),
  splitSessionId: Schema.optional(Schema.String),
  runtime: Schema.optional(Schema.String),
  requestId: Schema.optional(Schema.String),
  machine: Schema.optional(MachineName),
  projectId: Schema.optional(Schema.String),
  files: Attachments,
  from: Schema.optional(Schema.Array(SessionRef)),
  to: Schema.optional(Schema.Array(SessionRef)),
  with: Schema.optional(Schema.Array(SessionRef)),
  issueId: Schema.optional(Schema.String),
})

export type RunPayload = typeof RunPayload.Type

export const RunSuccess = Schema.Struct({
  sessionId: SessionId,
  machine: Schema.optional(MachineName),
  harness: Schema.String,
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  routing: RoutingOnWire,
  notes: Schema.optional(Schema.Array(MachineNote)),
})

export const HandoffPayload = Schema.Struct({
  harness: Schema.optional(
    Schema.String.annotate({
      description:
        "The harness to run the session on. Leave it out to keep the current one; then --provider and --model change only what you pass",
    }),
  ),
  provider: Schema.optional(
    Schema.String.annotate({
      description: "The provider. With --harness, leave it out for that harness's default",
    }),
  ),
  model: Schema.optional(
    Schema.String.annotate({
      description:
        "The model. With --harness or --provider, leave it out for the default. See vibest api harness.models",
    }),
  ),
  machine: Schema.optional(
    MachineName.annotate({
      description: "The machine the session runs on; a handoff to another machine is refused",
    }),
  ),
})

export const HandoffSuccess = Schema.Struct({
  sessionId: SessionId,
  harness: Schema.String,
  provider: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  runtime: Schema.String,
  message: Schema.String,
})

export const LaunchPayload = Schema.Struct({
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
  runtimeSessionId: Schema.optional(Schema.String),
  runtime: Schema.optional(Schema.String),
})

export type LaunchPayload = typeof LaunchPayload.Type

export const LaunchSuccess = Schema.Struct({
  sessionId: SessionId,
  projectId: ProjectId,
  runtime: Schema.String,
  terminal: TerminalTarget,
  place: Schema.String,
  attach: Schema.NullOr(Schema.Array(Schema.String)),
  routingSummary: Schema.optional(Schema.String),
})

export const SendBody = Schema.Struct({
  text: Schema.String,
  requestId: Schema.optional(RequestId),
  actor: Schema.optional(SessionActor),
  delivery: Schema.optional(Delivery),
})

export type SendBody = typeof SendBody.Type

export const SeenBody = Schema.Struct({ finishedTurns: Schema.Number })

export const ProjectAddBody = Schema.Struct({ directory: LocalPath })

export const ProjectArchiveBody = Schema.Struct({ force: Schema.optional(Schema.Boolean) })

export const MachineAddBody = Schema.Struct({ name: MachineName, target: Schema.String })

export const AttentionReplyBody = Schema.Struct({
  message: Schema.String.annotate({ description: "The reply text; - reads it from stdin" }),
})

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

export const ClaimPayload = Schema.Struct({
  sessionId: Schema.optional(Schema.String),
  harness: Schema.optional(Schema.String),
  agent: Schema.optional(Schema.String),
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
