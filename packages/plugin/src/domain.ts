import { Session } from "@vibest/schema"
import { isAcceptedName } from "@vibest/schema/agent"
import type { Environment } from "@vibest/schema/environment"
import { PluginContext } from "@vibest/schema/plugin-context"
import type { SubscriptionLimit } from "@vibest/schema/subscription"

import {
  SessionRefused,
  SessionSendFailed,
  SessionStopFailed,
  ToolRefused,
  type AgentFailures,
  type SessionFailures,
  type ToolFailures,
  type Writable,
} from "./public/failures.ts"

export type { Environment } from "@vibest/schema/environment"

export type { Session } from "@vibest/schema/session"

export { isAcceptedName }

export {
  SessionRefused,
  SessionSendFailed,
  SessionStopFailed,
  ToolRefused,
  type AgentFailures,
  type SessionFailures,
  type ToolFailures,
  type Writable,
}

export const SendInput = Session.SendInput

export type SendInput = typeof SendInput.Type

export type SessionStop = PluginContext.StopInput

export interface SubscriptionReport {
  readonly harness: string
  readonly provider?: string
  readonly limits: ReadonlyArray<SubscriptionLimit>
}

export interface EnvironmentNote {
  readonly message: string
  readonly fix?: string
  readonly kept?: false
}

export const { IssueRef, SessionCarrier, AgentChoice, SessionStart, ToolExecution } = PluginContext

export type IssueRef = PluginContext.IssueRef

export type SessionCarrier = PluginContext.SessionCarrier

export type AgentChooseBefore = Writable<typeof AgentChoice.Type, "agent"> & { readonly entry?: boolean }

export type SessionStartBefore = Writable<
  typeof SessionStart.Type,
  "prompt" | "harness" | "provider" | "model" | "environmentId" | "runtime"
>

export type ToolExecuteBefore = typeof ToolExecution.Type

export interface SessionHooks {
  readonly "start.before": SessionStartBefore
}

export interface AgentHooks {
  readonly "experimental.choose.before": AgentChooseBefore
}

export interface ToolHooks {
  readonly "experimental.execute.before": ToolExecuteBefore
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

export interface EnvironmentHooks {
  readonly "connect.after": Environment.Info
  readonly "remove.after": Environment.Info
}

export const HOOKS = {
  session: ["start.before"],
  agent: ["experimental.choose.before"],
  tool: ["experimental.execute.before"],
  environment: ["connect.after", "remove.after"],
} as const satisfies {
  readonly session: ReadonlyArray<keyof SessionHooks>
  readonly agent: ReadonlyArray<keyof AgentHooks>
  readonly tool: ReadonlyArray<keyof ToolHooks>
  readonly environment: ReadonlyArray<keyof EnvironmentHooks>
}

export interface EnvironmentHookOptions {
  readonly runtime?: string
}

export type { PluginOptions } from "./public/failures.ts"
