import type { Machine } from "@vibest/schema/machine"
import type { Session } from "@vibest/schema/session"
import type { Subscription, SubscriptionLimit } from "@vibest/schema/subscription"
import { Schema } from "effect"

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

export interface SessionSend {
  readonly to: string
  readonly text: string
  readonly request?: string
}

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

interface SessionContext {
  readonly directory: string
  readonly parentSessionId: string | undefined
  readonly harnesses: ReadonlyArray<Session.HarnessInfo>
  readonly subscriptions: ReadonlyArray<Subscription>
}

export interface AgentChooseBefore {
  readonly directory: string
  readonly parentSessionId: string | undefined
  readonly prompt: string
  readonly files: ReadonlyArray<string>
  readonly issues?: ReadonlyArray<IssueRef> | undefined
  agent: string | undefined
}

export interface SessionStartBefore extends SessionContext {
  readonly agent: string
  prompt: string
  readonly files: ReadonlyArray<string>
  harness: string | undefined
  provider: string | undefined
  model: string | undefined
  machine: string
  runtime: string | undefined
  readonly parentRuntime: string | undefined
  readonly issues?: ReadonlyArray<IssueRef> | undefined
  readonly handoff?: { readonly from: SessionCarrier } | undefined
}

export interface IssueRef {
  readonly ref: string
  readonly title: string
}

export interface SessionCarrier {
  readonly harness: string
  readonly provider?: string | undefined
  readonly model?: string | undefined
}

export interface SessionHandoff {
  readonly harness?: string
  readonly provider?: string
  readonly model?: string
}

export interface ToolExecuteBefore {
  readonly session: {
    readonly sessionId: string
    readonly agent: string
    readonly projectId: string
    readonly projectDir: string
    readonly directory: string
  }
  readonly tool: string
  readonly input: Schema.JsonObject
  readonly cwd: string
}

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
