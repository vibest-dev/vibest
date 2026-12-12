import type { Machine } from "@vibest/schema/machine"
import { Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { Subscription, type SubscriptionLimit } from "@vibest/schema/subscription"
import { Schema, Struct } from "effect"

export type { Machine } from "@vibest/schema/machine"

export type { Session } from "@vibest/schema/session"

export class SessionRefused extends Schema.TaggedError<SessionRefused>()("SessionRefused", { reason: Schema.String }) {}

export class ToolRefused extends Schema.TaggedError<ToolRefused>()("ToolRefused", { reason: Schema.String }) {}

export class SessionSendFailed extends Schema.TaggedError<SessionSendFailed>()("SessionSendFailed", {
  message: Schema.String,
}) {}

export class SessionHandoffFailed extends Schema.TaggedError<SessionHandoffFailed>()("SessionHandoffFailed", {
  message: Schema.String,
}) {}

export class SessionStopFailed extends Schema.TaggedError<SessionStopFailed>()("SessionStopFailed", {
  message: Schema.String,
}) {}

export const SendInput = Session.SendInput.mapFields((fields) => ({
  ...Struct.pick(fields, ["text"]),
  ...Struct.pick(SessionEvent.InboxEnqueued.data.fields, ["requestId"]),
}))

export type SessionSend = typeof SendInput.Type

export interface SessionStop {
  readonly idleSinceAt?: number
}

export interface SubscriptionReport {
  readonly harness: string
  readonly provider?: string
  readonly limits: ReadonlyArray<SubscriptionLimit>
}

export interface MachineNote {
  readonly message: string
  readonly fix?: string
}

export type Writable<T, K extends keyof T> = Omit<T, K> & { -readonly [P in K]: T[P] }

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

export type AgentChooseBefore = Writable<typeof AgentChoice.Type, "agent">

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

export type SessionStartBefore = Writable<
  typeof SessionStart.Type,
  "prompt" | "harness" | "provider" | "model" | "machine" | "runtime"
>

export interface SessionHandoff {
  readonly harness?: string
  readonly provider?: string
  readonly model?: string
}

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

export type ToolExecuteBefore = typeof ToolExecution.Type

export interface SessionHooks {
  readonly "start.before": SessionStartBefore
}

export interface SessionFailures extends Record<keyof SessionHooks, unknown> {
  readonly "start.before": SessionRefused
}

export interface AgentHooks {
  readonly "experimental.choose.before": AgentChooseBefore
}

export interface AgentFailures extends Record<keyof AgentHooks, unknown> {
  readonly "experimental.choose.before": SessionRefused
}

export interface ToolHooks {
  readonly "experimental.execute.before": ToolExecuteBefore
}

export interface ToolFailures extends Record<keyof ToolHooks, unknown> {
  readonly "experimental.execute.before": ToolRefused
}

export interface AgentDefinition {
  readonly id: string
  readonly description: string
  readonly system: string
  readonly harness?: string
  readonly provider?: string
  readonly model?: string
  readonly mcpServers?: ReadonlyArray<string>
  readonly warnings?: ReadonlyArray<string>
}

export interface InvalidAgent {
  readonly id?: string
  readonly source: string
  readonly error: string
}

export interface AgentEditor {
  add(definition: AgentDefinition): void
  invalid(agent: InvalidAgent): void
}

export interface MachineHooks {
  readonly "connect.after": Machine.Info
  readonly "remove.after": Machine.Info
}

export const HOOKS = {
  session: ["start.before"],
  agent: ["experimental.choose.before"],
  tool: ["experimental.execute.before"],
  machine: ["connect.after", "remove.after"],
} as const satisfies {
  readonly session: ReadonlyArray<keyof SessionHooks>
  readonly agent: ReadonlyArray<keyof AgentHooks>
  readonly tool: ReadonlyArray<keyof ToolHooks>
  readonly machine: ReadonlyArray<keyof MachineHooks>
}

export interface MachineHookOptions {
  readonly runtime?: string
}

export type PluginOptions = Schema.JsonObject
