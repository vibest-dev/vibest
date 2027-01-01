import type { DecisionError } from "@vibest/schema/generate-public"
import type { Issue } from "@vibest/schema/issue"
import type { Generate } from "@vibest/schema/provider"
import type { Workflow } from "@vibest/schema/workflow"
import type { Cause, Effect, Scope } from "effect"

import type {
  AgentEditor,
  AgentFailures,
  AgentHooks,
  EnvironmentHookOptions,
  EnvironmentHooks,
  EnvironmentNote,
  PluginOptions,
  SendInput,
  Session,
  SessionFailures,
  SessionHooks,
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

export interface EnvironmentDomain {
  readonly hook: <Name extends keyof EnvironmentHooks>(
    name: Name,
    callback: (event: EnvironmentHooks[Name]) => Effect.Effect<ReadonlyArray<EnvironmentNote> | void>,
    options?: EnvironmentHookOptions,
  ) => Effect.Effect<Registration, never, Scope.Scope>
}

export interface SessionDomain {
  readonly hook: Hooks<SessionHooks, SessionFailures>
  readonly list: (options?: { readonly stopped: boolean }) => Effect.Effect<ReadonlyArray<Session.Info>>
  readonly issuesOf: (
    ids: ReadonlyArray<Session.Id>,
  ) => Effect.Effect<ReadonlyMap<string, ReadonlyArray<Pick<Issue.Info, "status" | "updatedAt">>>>
  readonly keptByAutomation: (ids: ReadonlyArray<Session.Id>) => Effect.Effect<ReadonlySet<string>>
  readonly get: (id: string) => Effect.Effect<Session.Info | undefined>
  readonly status: (id: string) => Effect.Effect<Session.Status | undefined>
  readonly sentIn: (sessionId: string, executionId: number) => Effect.Effect<number>
  readonly workflowStatus: (id: string) => Effect.Effect<Workflow.Status | undefined>
  readonly send: (sessionId: string, input: SendInput) => Effect.Effect<void, SessionSendFailed>
  readonly stop: (id: string, options?: SessionStop) => Effect.Effect<boolean, SessionStopFailed>
  readonly archive: (
    id: Session.Id,
    options: { readonly idleSinceAt: number },
  ) => Effect.Effect<void, { readonly message: string }>
}

interface GenerateDomain {
  readonly decisions: (request: Generate.DecisionRequest) => Effect.Effect<Generate.DecisionResult, DecisionError>
}

interface SubscriptionDomain {
  readonly report: (input: SubscriptionReport) => Effect.Effect<void>
}

export interface Context {
  readonly options: PluginOptions
  readonly failed: (cause: Cause.Cause<unknown>) => void
  readonly agent: AgentDomain
  readonly environment: EnvironmentDomain
  readonly runtime: RuntimeDomain
  readonly harness: HarnessDomain
  readonly subscription: SubscriptionDomain
  readonly event: EventDomain
  readonly generate: GenerateDomain
  readonly session: SessionDomain
  readonly tool: ToolDomain
}

export interface Plugin {
  readonly id: string
  readonly effect: (context: Context) => Effect.Effect<void, never, Scope.Scope>
}

export const define = (plugin: Plugin) => plugin
