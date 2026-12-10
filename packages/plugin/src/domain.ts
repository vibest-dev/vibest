import type { ExecutionOutcome } from "@vibest/schema/event"
import type { AgentStatus } from "@vibest/schema/session"
import type { Subscription, SubscriptionLimit } from "@vibest/schema/subscription"
import type { SessionRef } from "@vibest/schema/terminal"
import { Schema } from "effect"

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

export interface PluginSession {
  readonly sessionId: string
  readonly projectId: string
  readonly agent: string
  readonly title: string
  readonly parentSessionId: string | null
  readonly to: ReadonlyArray<SessionRef>
  readonly status: AgentStatus
  readonly lastActiveAt: number
  readonly waiting: boolean
  readonly latest: {
    readonly executionId: number
    readonly outcome: ExecutionOutcome
    readonly sentCount: number
    readonly endedAt: number
  } | null
}

export interface SessionSend {
  readonly to: string
  readonly message: string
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

interface MachineRuntime {
  readonly runtime: string
  readonly status: "online" | "offline" | "blocked"
  readonly reason?: string | undefined
}

export interface MachineNote {
  readonly message: string
  readonly fix?: string
}

interface MachineRuntimeThere extends MachineRuntime {
  readonly link?: Readonly<Record<string, string>> | undefined
}

export interface MachineEvent {
  readonly name: string
  readonly target: string
  readonly machineId: string
  readonly runtimes: ReadonlyArray<MachineRuntimeThere>
}

export interface MachineInfo {
  readonly machine: string
  readonly runtimes: ReadonlyArray<MachineRuntime>
  readonly harnesses: ReadonlyArray<string>
}

export interface HarnessOption {
  readonly harness: string
  readonly available: boolean
  readonly reason?: string | undefined
}

interface SessionContext {
  readonly directory: string
  readonly parentSessionId: string | undefined
  readonly harnesses: ReadonlyArray<HarnessOption>
  readonly subscriptions: ReadonlyArray<Subscription>
}

export interface SessionAgent {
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
  readonly machines: ReadonlyArray<MachineInfo>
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

export interface SessionToolExecuteBefore {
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
  readonly "agent.choose": SessionAgent
  readonly "start.before": SessionStartBefore
  readonly "tool.execute.before": SessionToolExecuteBefore
}

export interface SessionFailures extends Record<keyof SessionHooks, unknown> {
  readonly "agent.choose": SessionRefused
  readonly "start.before": SessionRefused
  readonly "tool.execute.before": ToolRefused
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
  readonly "connect.after": MachineEvent
  readonly "remove.after": MachineEvent
}

export interface MachineHookOptions {
  readonly runtime?: string
}

export type PluginOptions = Schema.JsonObject
