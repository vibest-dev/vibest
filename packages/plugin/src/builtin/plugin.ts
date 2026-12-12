import type { Effect, Scope } from "effect"

import type {
  AgentEditor,
  AgentFailures,
  AgentHooks,
  MachineHookOptions,
  MachineHooks,
  MachineNote,
  PluginOptions,
  Session,
  SessionFailures,
  SessionHandoff,
  SessionHandoffFailed,
  SessionHooks,
  SessionSend,
  SessionSendFailed,
  SessionStop,
  SessionStopFailed,
  SubscriptionReport,
  ToolFailures,
  ToolHooks,
} from "../domain.ts"
import type { EventDomain } from "./event.ts"
import type { HarnessDomain } from "./harness.ts"
import type { Hooks, Registration, Transform } from "./registration.ts"
import type { RuntimeDomain } from "./runtime.ts"

export interface AgentDomain {
  readonly hook: Hooks<AgentHooks, AgentFailures>
  readonly transform: Transform<AgentEditor>
}

export interface ToolDomain {
  readonly hook: Hooks<ToolHooks, ToolFailures>
}

export interface MachineDomain {
  readonly hook: <Name extends keyof MachineHooks>(
    name: Name,
    callback: (event: MachineHooks[Name]) => Effect.Effect<ReadonlyArray<MachineNote> | void>,
    options?: MachineHookOptions,
  ) => Effect.Effect<Registration, never, Scope.Scope>
}

export interface SessionDomain {
  readonly hook: Hooks<SessionHooks, SessionFailures>
  readonly list: () => Effect.Effect<ReadonlyArray<Session.Info>>
  readonly get: (id: string) => Effect.Effect<Session.Info | undefined>
  readonly status: (id: string) => Effect.Effect<Session.Status | undefined>
  readonly sentIn: (sessionId: string, executionId: number) => Effect.Effect<number>
  readonly send: (sessionId: string, input: SessionSend) => Effect.Effect<void, SessionSendFailed>
  readonly stop: (id: string, options?: SessionStop) => Effect.Effect<boolean, SessionStopFailed>
  readonly handoff: (id: string, choice: SessionHandoff) => Effect.Effect<string, SessionHandoffFailed>
}

interface SubscriptionDomain {
  readonly report: (input: SubscriptionReport) => Effect.Effect<void>
}

export interface Context {
  readonly options: PluginOptions
  readonly agent: AgentDomain
  readonly machine: MachineDomain
  readonly runtime: RuntimeDomain
  readonly harness: HarnessDomain
  readonly subscription: SubscriptionDomain
  readonly event: EventDomain
  readonly session: SessionDomain
  readonly tool: ToolDomain
}

export interface Plugin {
  readonly id: string
  readonly effect: (context: Context) => Effect.Effect<void, never, Scope.Scope>
}

export const define = (plugin: Plugin) => plugin
