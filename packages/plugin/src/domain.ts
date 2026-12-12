import type { Machine } from "@vibest/schema/machine"
import { PluginContext } from "@vibest/schema/plugin-context"
import type { SubscriptionLimit } from "@vibest/schema/subscription"
import { Schema } from "effect"

export type { Machine } from "@vibest/schema/machine"

export type { Session } from "@vibest/schema/session"

export class SessionRefused extends Schema.TaggedError<SessionRefused>()("SessionRefused", { reason: Schema.String }) {}

export class ToolRefused extends Schema.TaggedError<ToolRefused>()("ToolRefused", { reason: Schema.String }) {}

export class SessionSendFailed extends Schema.TaggedError<SessionSendFailed>()("SessionSendFailed", {
  message: Schema.String,
}) {}

export class SessionStopFailed extends Schema.TaggedError<SessionStopFailed>()("SessionStopFailed", {
  message: Schema.String,
}) {}

export const SendInput = PluginContext.SendInput

export type SessionSend = PluginContext.SendInput

export type SessionStop = PluginContext.StopInput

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

export const { IssueRef, SessionCarrier, AgentChoice, SessionStart, ToolExecution } = PluginContext

export type IssueRef = PluginContext.IssueRef

export type SessionCarrier = PluginContext.SessionCarrier

export type AgentChooseBefore = Writable<typeof AgentChoice.Type, "agent">

export type SessionStartBefore = Writable<
  typeof SessionStart.Type,
  "prompt" | "harness" | "provider" | "model" | "machine" | "runtime"
>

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
