import { ExecutionOutcome, ProcessEndReason, type SessionActor, type Actor } from "@vibest/schema/event"
import { ProjectId, SessionId } from "@vibest/schema/id"
import { Routing } from "@vibest/schema/plugin"
import { AgentStatus, ExecutionState } from "@vibest/schema/session"
import { type Terminal, TerminalTarget } from "@vibest/schema/terminal"
import { Schema } from "effect"

const NewSessionFields = {
  id: Schema.String,
  projectId: Schema.String,
  agent: Schema.String,
  harnessId: Schema.String,
  harnessSessionId: Schema.NullOr(Schema.String),
  runtime: Schema.String,
  terminal: Schema.NullOr(TerminalTarget),
  name: Schema.String,
  provider: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  status: AgentStatus,
  startedAt: Schema.NullOr(Schema.Number),
  exitedAt: Schema.NullOr(Schema.Number),
  executionState: ExecutionState,
  executionPromptedAt: Schema.Number,
  routing: Schema.optional(Routing),
  createdAt: Schema.Number,
  lastActiveAt: Schema.Number,
}

export const NewSession = Schema.Struct(NewSessionFields)

export type NewSession = typeof NewSession.Type

const IntegrationVersion = Schema.Struct({ version: Schema.String, protocol: Schema.Number })

export const SessionProcess = Schema.Struct({
  id: Schema.Number,
  harness: Schema.String,
  provider: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  routing: Schema.NullOr(Routing),
  runtime: Schema.String,
  terminal: Schema.NullOr(TerminalTarget),
  pid: Schema.NullOr(Schema.Number),
  harnessSessionId: Schema.NullOr(Schema.String),
  placedAt: Schema.NullOr(Schema.Number),
  readyAt: Schema.NullOr(Schema.Number),
  endedAt: Schema.NullOr(Schema.Number),
  endReason: Schema.NullOr(ProcessEndReason),
  integration: Schema.NullOr(IntegrationVersion),
})

export const OpenExecution = Schema.Struct({
  id: Schema.Number,
  process: Schema.NullOr(Schema.Number),
  allocatedAt: Schema.Number,
  startedAt: Schema.NullOr(Schema.Number),
})

export const LastExecution = Schema.Struct({
  id: Schema.Number,
  process: Schema.NullOr(Schema.Number),
  outcome: ExecutionOutcome,
  startedAt: Schema.NullOr(Schema.Number),
  endedAt: Schema.NullOr(Schema.Number),
  reply: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(Schema.Struct({ message: Schema.String, kind: Schema.optional(Schema.Literal("limit")) })),
})

export const SessionChoice = Schema.Struct({
  harness: Schema.String,
  provider: Schema.NullOr(Schema.String),
  model: Schema.NullOr(Schema.String),
  runtime: Schema.String,
})

export const SessionRow = Schema.Struct({
  id: SessionId,
  projectId: ProjectId,
  agent: Schema.String,
  title: Schema.String,
  status: AgentStatus,
  createdAt: Schema.Number,
  lastActiveAt: Schema.Number,
  endedAt: Schema.NullOr(Schema.Number),
  parentSessionId: Schema.NullOr(SessionId),
  choice: SessionChoice,
  process: Schema.NullOr(SessionProcess),
  openExecution: Schema.NullOr(OpenExecution),
  lastExecution: Schema.NullOr(LastExecution),
})

export type SessionRow = typeof SessionRow.Type

export const archived = (row: Pick<SessionRow, "endedAt">) => row.endedAt !== null

export const exitedAt = (row: Pick<SessionRow, "process">) => row.process?.endedAt ?? null

export const isRoot = (row: Pick<SessionRow, "parentSessionId">) => row.parentSessionId === null

export const sessionEnded = (row: SessionRow | undefined) =>
  row === undefined || exitedAt(row) !== null || archived(row)

export const terminalOf = (row: Pick<SessionRow, "process">): Terminal | null => {
  const process = row.process

  return process === null || process.endedAt !== null || process.terminal === null || process.runtime === ""
    ? null
    : { runtime: process.runtime, target: process.terminal }
}

export const runtimeOf = (row: Pick<SessionRow, "process">) => row.process?.runtime ?? ""

export const harnessIdOf = (row: Pick<SessionRow, "process">) => row.process?.harness ?? ""

export const placedTerminal = (row: Pick<SessionRow, "process">): Terminal | undefined => {
  const process = row.process

  return process === null || process.endedAt !== null || process.terminal === null || process.runtime === ""
    ? undefined
    : { runtime: process.runtime, target: process.terminal }
}

export const pidOf = (row: Pick<SessionRow, "process">) => row.process?.pid ?? undefined

export const reportedOf = (row: SessionRow | undefined) =>
  row?.process == null
    ? undefined
    : {
        pid: row.process.pid ?? undefined,
        ready: row.process.readyAt ?? undefined,
        integration: row.process.integration ?? undefined,
      }

export const executionStateOf = (row: Pick<SessionRow, "openExecution" | "lastExecution">) =>
  row.openExecution !== null ? "open" : (row.lastExecution?.outcome ?? "none")

export const executionStartedAt = (row: Pick<SessionRow, "openExecution" | "lastExecution">) =>
  row.openExecution?.allocatedAt ?? 0

export type NewInboxRow = {
  readonly sessionId: string
  readonly text: string
}

export type RunBefore = {
  readonly id: string
  readonly harness: string
  readonly provider: string | undefined
  readonly model: string | undefined
  readonly runtime: string
  readonly routing: typeof Routing.Type | undefined
}

export type RepositoryRow = { readonly path: string; readonly url: string | undefined }

export type ProcessStart = {
  readonly harness: string
  readonly provider?: string
  readonly model?: string
  readonly routing?: Routing
  readonly runtime: string
  readonly terminal?: TerminalTarget | undefined
  readonly resume?: string
  readonly pid?: number
}

export type Integration = { readonly version: string; readonly protocol: number }

export const actorKey = (sender: Actor) => {
  if (sender.type === "plugin") return `plugin:${sender.plugin}`

  return sender.type === "session" ? `${sender.machine ?? ""}/${sender.sessionId}` : sender.type
}

export const localSessionOf = (sender: Actor) =>
  sender.type === "session" && sender.machine === undefined ? sender.sessionId : undefined

export type ActorSql = {
  readonly senderType: string
  readonly senderSessionId: string | null
  readonly senderAgent: string | null
  readonly senderTitle: string | null
  readonly senderMachine: string | null
  readonly senderPlugin: string | null
}

export const actorColumns = (sender: Actor) => ({
  type: sender.type,
  session: sender.type === "session" ? sender.sessionId : null,
  agent: sender.type === "session" ? (sender.agent ?? null) : null,
  title: sender.type === "session" ? (sender.title ?? null) : null,
  machine: sender.type === "session" ? (sender.machine ?? null) : null,
  plugin: sender.type === "plugin" ? sender.plugin : null,
})

export const actorOfRow = (row: ActorSql) => ({
  type: row.senderType,
  ...(row.senderSessionId !== null && { sessionId: row.senderSessionId }),
  ...(row.senderAgent !== null && { agent: row.senderAgent }),
  ...(row.senderTitle !== null && { title: row.senderTitle }),
  ...(row.senderMachine !== null && { machine: row.senderMachine }),
  ...(row.senderPlugin !== null && { plugin: row.senderPlugin }),
})

export type SessionActorSql = {
  readonly actorSessionId: string | null
  readonly actorAgent: string | null
  readonly actorTitle: string | null
  readonly actorMachine: string | null
}

export const sessionActorOfRow = (row: SessionActorSql): SessionActor | null =>
  row.actorSessionId === null
    ? null
    : {
        type: "session",
        sessionId: row.actorSessionId,
        ...(row.actorAgent !== null && { agent: row.actorAgent }),
        ...(row.actorTitle !== null && { title: row.actorTitle }),
        ...(row.actorMachine !== null && { machine: row.actorMachine }),
      }

export type InboxSql = ActorSql & {
  readonly id: number
  readonly sessionId: string
  readonly text: string
  readonly status: string
  readonly delivery: "steer" | "queue"
}

export type ExecutionEnd = {
  readonly outcome: typeof ExecutionOutcome.Type
  readonly failure?: ExecutionFailure
  readonly conversation?: string
  readonly reply?: string
}

export type ExecutionFailure = { readonly message: string; readonly kind?: "limit"; readonly resetAt?: number }

export const failureOf = (error: string | undefined): ExecutionFailure | undefined =>
  error === undefined || error === "" ? undefined : { message: error }

export const limitFailure = (message: string, resetAt: number | undefined): ExecutionFailure => ({
  message,
  kind: "limit",
  ...(resetAt !== undefined && { resetAt }),
})

export type LimitAbout = {
  readonly provider?: string | undefined
  readonly windows?: ReadonlyArray<string> | undefined
}

export const limitText = (failure: ExecutionFailure, about: LimitAbout = {}) => {
  const details = [
    ...(about.provider === undefined ? [] : [`provider ${about.provider}`]),
    ...(about.windows === undefined || about.windows.length === 0 ? [] : [`${about.windows.join(", ")} exhausted`]),
    failure.resetAt === undefined ? "no reset time reported" : `resets ${new Date(failure.resetAt).toISOString()}`,
  ]

  return `${failure.message} (${details.join("; ")})`
}

export const toInbox = (row: InboxSql) => {
  return {
    id: row.id,
    sender: actorOfRow(row),
    recipient: row.sessionId,
    text: row.text,
    status: row.status,
    delivery: row.delivery,
  }
}

export const decodeRoutingJson = Schema.decodeSync(Schema.fromJsonString(Routing))

export type SessionBrief = {
  readonly task: string | null
}
