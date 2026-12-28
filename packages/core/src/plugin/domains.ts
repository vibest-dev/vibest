import type {
  AgentDefinition as PluginAgentDefinition,
  AgentEditor,
  InvalidAgent,
  Harness as PluginHarness,
  Runtime as PluginRuntime,
  SubscriptionReport,
  Transform,
} from "@vibest/plugin/builtin"
import type { Name as AgentName } from "@vibest/schema/agent"
import type { Id as EnvironmentId } from "@vibest/schema/environment"
import type { Id as HarnessId } from "@vibest/schema/harness"
import type { Status as RuntimeRow } from "@vibest/schema/runtime"
import type { HarnessUnavailable, NoRuntime } from "@vibest/schema/session"
import type { Subscription } from "@vibest/schema/subscription"
import type { Effect, Stream } from "effect"

export type RuntimeDefinition = PluginRuntime.RuntimeDefinition

export type HarnessDefinition = PluginHarness.HarnessDefinition

export type AgentDefinition = PluginAgentDefinition

export type Caller = PluginRuntime.RuntimeCaller & { readonly id: string; readonly name?: string }

export interface RuntimesDomain extends PluginRuntime.RuntimeDomain {
  readonly all: Effect.Effect<ReadonlyArray<RuntimeDefinition>>
  readonly route: (id: string) => Effect.Effect<RuntimeDefinition, NoRuntime>
  readonly choose: (id: string) => Effect.Effect<RuntimeDefinition, NoRuntime>
  readonly find: (id: string | null | undefined) => RuntimeDefinition | undefined
  readonly statuses: Effect.Effect<
    ReadonlyArray<{ readonly runtime: RuntimeDefinition; readonly status: PluginRuntime.RuntimeStatus }>
  >
  readonly here: Effect.Effect<ReadonlyArray<RuntimeRow>>
  readonly online: (runtime: RuntimeDefinition) => Effect.Effect<void, NoRuntime>
  readonly at: (environmentId: EnvironmentId) => Effect.Effect<ReadonlyArray<RuntimeRow> | undefined>
  readonly heard: (environmentId: EnvironmentId, rows: ReadonlyArray<RuntimeRow>) => Effect.Effect<void>
  readonly report: (environmentId: EnvironmentId, row: RuntimeRow) => Effect.Effect<void>
  readonly forget: (environmentId: EnvironmentId) => Effect.Effect<void>
  readonly callers: Effect.Effect<ReadonlyArray<Caller>>
  readonly added: Stream.Stream<ReadonlyArray<string>>
  readonly mirrors: Stream.Stream<void>
}

export type LoadedHarness = Omit<HarnessDefinition, "id"> & { readonly id: HarnessId }

export interface HarnessesDomain extends PluginHarness.HarnessDomain {
  readonly all: ReadonlyArray<LoadedHarness>
  readonly get: (id: string) => Effect.Effect<LoadedHarness, HarnessUnavailable>
  readonly find: (id: string | null | undefined) => LoadedHarness | undefined
}

export type RegisteredAgent = Omit<AgentDefinition, "id"> & { readonly id: AgentName; readonly plugin: string }

export type RejectedAgent = InvalidAgent & { readonly plugin: string }

export interface AgentsDomain {
  readonly all: ReadonlyArray<RegisteredAgent>
  readonly invalid: ReadonlyArray<RejectedAgent>
  readonly find: (id: string | null | undefined) => RegisteredAgent | undefined
  readonly transformFor: (plugin: string) => Transform<AgentEditor>
}

export interface SubscriptionsDomain {
  readonly list: Effect.Effect<ReadonlyArray<Subscription>>
  readonly read: Effect.Effect<ReadonlyArray<Subscription>>
  readonly report: (input: SubscriptionReport) => Effect.Effect<void>
  readonly poll: Effect.Effect<void>
}

export interface HostEnv {
  readonly drop: (names: ReadonlyArray<string>) => void
}
