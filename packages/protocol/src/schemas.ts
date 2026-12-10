import { Event, ExecutionOutcome, ProcessEndReason } from "@vibest/schema/event"
import { MachineName, ProjectId, SessionId } from "@vibest/schema/id"
import { ListedMachine, MachineKind } from "@vibest/schema/machine"
import { Change, Routing } from "@vibest/schema/plugin"
import { ProjectStatus } from "@vibest/schema/project"
import { AgentStatus, HarnessInfo } from "@vibest/schema/session"
import { SessionRef, Terminal } from "@vibest/schema/terminal"
import { Schema, SchemaTransformation } from "effect"

const RoutingTraceEntry = Schema.Struct({
  plugin: Schema.String,
  hook: Schema.String,
  outcome: Schema.Literals(["ok", "refused", "crashed", "timeout"]),
  durationMs: Schema.Number,
  changes: Schema.Array(Change),
  reason: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
})

const RoutingWire = Schema.Struct({
  decisions: Schema.Record(Schema.String, Schema.String),
  trace: Schema.Array(RoutingTraceEntry),
})

export const RoutingOnWire = RoutingWire.pipe(
  Schema.decodeTo(
    Routing,
    SchemaTransformation.transform<typeof Routing.Encoded, typeof RoutingWire.Type>({
      decode: ({ decisions, trace }) => ({
        decidedBy: decisions,
        trace: trace.map(({ durationMs, ...entry }) => ({ ...entry, ms: durationMs })),
      }),
      encode: ({ decidedBy, trace }) => ({
        decisions: decidedBy,
        trace: trace.map(({ ms, ...entry }) => ({ ...entry, durationMs: ms })),
      }),
    }),
  ),
)

export const BooleanFromQuery = Schema.Literals(["true", "false"]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (s) => s === "true",
      encode: (b) => (b ? "true" : "false"),
    }),
  ),
)

export const IntFromQuery = Schema.FiniteFromString.check(Schema.isInt())

export const NonNegativeIntFromQuery = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))

export const ServerIdentity = Schema.Struct({
  pid: Schema.optional(Schema.Number),
  instance: Schema.optional(Schema.String),
  command: Schema.optional(Schema.Array(Schema.String)),
  startedAt: Schema.optional(Schema.Number),
})

export type ServerIdentity = typeof ServerIdentity.Type

export const RuntimeStatus = Schema.Struct({
  kind: Schema.String,
  status: Schema.String,
  reason: Schema.optional(Schema.String),
})

export type RuntimeStatus = typeof RuntimeStatus.Type

export const RuntimeDoctor = Schema.Struct({
  runtime: Schema.String,
  status: Schema.String,
  reason: Schema.optional(Schema.String),
  name: Schema.String,
  checks: Schema.Array(
    Schema.Struct({
      ok: Schema.Boolean,
      subject: Schema.optional(Schema.String),
      message: Schema.String,
      fix: Schema.optional(Schema.String),
    }),
  ),
})

export const UpdateStatus = Schema.Struct({
  checked: Schema.NullOr(Schema.Number),
  latest: Schema.NullOr(Schema.String),
  checking: Schema.Boolean,
})

export type UpdateStatus = typeof UpdateStatus.Type

export const NOT_CHECKED: UpdateStatus = { checked: null, latest: null, checking: false }

export const PingResult = Schema.Struct({
  protocol: Schema.optional(Schema.Number),
  version: Schema.String,
  machineKind: Schema.optional(MachineKind),
  runtimes: Schema.optional(Schema.Array(RuntimeStatus)),
  update: Schema.optional(UpdateStatus),
  ...ServerIdentity.fields,
  capabilities: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
  generation: Schema.optional(Schema.Number),
  remote: Schema.optional(Schema.Array(Schema.String)),
})

export type Ping = typeof PingResult.Type

export const GitInfo = Schema.Struct({
  branch: Schema.String,
  pushed: Schema.Boolean,
  saved: Schema.Boolean,
  why: Schema.String,
  unknown: Schema.optional(Schema.String),
})

export const SessionExecution = Schema.Struct({
  executionId: Schema.Number,
  outcome: Schema.NullOr(ExecutionOutcome),
  summary: Schema.String,
  endedAt: Schema.NullOr(Schema.Number),
})

export type SessionExecution = typeof SessionExecution.Type

export const SessionInfo = Schema.Struct({
  sessionId: SessionId,
  title: Schema.String,
  agent: Schema.String,
  issues: Schema.Array(Schema.String),
  harness: Schema.String,
  provider: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  status: AgentStatus,
  startedAt: Schema.NullOr(Schema.Number),
  exitedAt: Schema.NullOr(Schema.Number),
  exitReason: Schema.NullOr(ProcessEndReason),
  waiting: Schema.Boolean,
  archivedAt: Schema.NullOr(Schema.Number),
  projectId: ProjectId,
  runtime: Schema.String,
  terminal: Schema.NullOr(Terminal),
  worktree: Schema.String,
  repositoryRoot: Schema.NullOr(Schema.String),
  git: Schema.NullOr(GitInfo),
  routing: Schema.optional(RoutingOnWire),
  createdAt: Schema.Number,
  lastActiveAt: Schema.Number,
  task: Schema.NullOr(Schema.String),
  execution: Schema.NullOr(SessionExecution),
  machine: Schema.optional(MachineName),
  view: Schema.optional(Schema.String),
})

export type SessionInfo = typeof SessionInfo.Type

export const SessionReply = Schema.Struct({
  executionId: Schema.Number,
  outcome: ExecutionOutcome,
  text: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(Schema.String),
  endedAt: Schema.NullOr(Schema.Number),
})

export const SessionStatusInfo = Schema.Struct({
  ...SessionInfo.fields,
  reply: Schema.optional(Schema.NullOr(SessionReply)),
})

export const ProjectRepository = Schema.Struct({
  path: Schema.String,
  identity: Schema.NullOr(Schema.String),
})

export type ProjectRepository = typeof ProjectRepository.Type

export const ProjectRow = Schema.Struct({
  projectId: ProjectId,
  directory: Schema.NullOr(Schema.String),
  status: ProjectStatus,
  repositories: Schema.Array(ProjectRepository),
  openAttentionCount: Schema.Number,
  machine: Schema.optional(MachineName),
})

export type ProjectRow = typeof ProjectRow.Type

export const EdgeMutual = Schema.Struct({ type: Schema.tag("mutual"), sessions: Schema.Array(SessionRef) })

export const EdgeDirected = Schema.Struct({
  type: Schema.tag("directed"),
  from: Schema.Array(SessionRef),
  to: Schema.Array(SessionRef),
})

export const EdgeChain = Schema.Struct({ type: Schema.tag("chain"), sessions: Schema.Array(SessionRef) })

export const EdgeSpec = Schema.Union([EdgeMutual, EdgeDirected, EdgeChain]).pipe(Schema.toTaggedUnion("type"))

export type EdgeSpec = typeof EdgeSpec.Type

export const SessionEdge = Schema.Struct({
  from: SessionRef,
  to: SessionRef,
})

export type SessionEdge = typeof SessionEdge.Type

export const WatchSession = Schema.Struct({
  ...SessionInfo.fields,
  parentSessionId: Schema.NullOr(Schema.String),
  finishedTurns: Schema.NullOr(Schema.Number),
  to: Schema.Array(SessionRef),
})

export type WatchSession = typeof WatchSession.Type

export const WatchEvent = Schema.Union([
  Schema.Struct({
    type: Schema.tag("snapshot"),
    projects: Schema.Array(ProjectRow),
    sessions: Schema.Array(WatchSession),
    machines: Schema.Array(ListedMachine),
    machineKind: Schema.optional(MachineKind),
  }),
  Schema.Struct({ type: Schema.tag("project.updated"), project: ProjectRow }),
  Schema.Struct({ type: Schema.tag("project.removed"), projectId: ProjectId, machine: Schema.optional(MachineName) }),
  Schema.Struct({ type: Schema.tag("session.updated"), session: WatchSession }),
  Schema.Struct({
    type: Schema.tag("session.ended"),
    sessionId: SessionId,
    projectId: ProjectId,
    machine: Schema.optional(MachineName),
  }),
  Schema.Struct({ type: Schema.tag("machine.updated"), machine: ListedMachine }),
  Schema.Struct({ type: Schema.tag("machine.removed"), machine: MachineName }),
  Schema.Struct({ type: Schema.tag("harness.updated"), harness: HarnessInfo, machine: Schema.optional(MachineName) }),
]).pipe(Schema.toTaggedUnion("type"))

export type WatchEvent = typeof WatchEvent.Type

export const StoredEvent = Schema.Struct({
  eventId: Event.ID,
  type: Schema.String,
  createdAt: Schema.Int,
  durable: Event.DurableEnvelope,
  data: Schema.Unknown,
})

export type StoredEvent = typeof StoredEvent.Type
