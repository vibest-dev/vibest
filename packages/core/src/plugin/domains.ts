import type {
  AgentDefinition as PluginAgentDefinition,
  AgentEditor,
  InvalidAgent,
  Harness as PluginHarness,
  Runtime as PluginRuntime,
  SubscriptionReport,
  Transform,
} from "@vibest/plugin/builtin"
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
  readonly find: (id: string | null | undefined) => RuntimeDefinition | undefined
  readonly statuses: Effect.Effect<
    ReadonlyArray<{ readonly runtime: RuntimeDefinition; readonly status: PluginRuntime.RuntimeStatus }>
  >
  readonly online: (runtime: RuntimeDefinition) => Effect.Effect<void, NoRuntime>
  readonly callers: Effect.Effect<ReadonlyArray<Caller>>
  readonly added: Stream.Stream<ReadonlyArray<string>>
}

export interface HarnessesDomain extends PluginHarness.HarnessDomain {
  readonly all: ReadonlyArray<HarnessDefinition>
  readonly get: (id: string) => Effect.Effect<HarnessDefinition, HarnessUnavailable>
  readonly find: (id: string | null | undefined) => HarnessDefinition | undefined
}

export type RegisteredAgent = AgentDefinition & { readonly plugin: string }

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
