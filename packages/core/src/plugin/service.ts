import type * as VibestPlugin from "@vibest/plugin/builtin"
import type { SessionRefused, PluginInfo, PluginsNotActive, Routing } from "@vibest/schema/plugin"
import type { AgentNotFound } from "@vibest/schema/session"
import { Context, type Effect } from "effect"

import type { LaunchChoice } from "../agent/launch.ts"
import type { Hooks } from "./hooks.ts"

export type EnvironmentHook = keyof VibestPlugin.EnvironmentHooks

export interface PluginNote extends VibestPlugin.EnvironmentNote {
  readonly plugin?: string
}

export type StartInput = Omit<VibestPlugin.SessionStartBefore, "subscriptions" | "files"> & {
  readonly files?: ReadonlyArray<string>
}

export type StartKind =
  | { readonly type: "new"; readonly parent?: LaunchChoice | undefined; readonly entry?: boolean }
  | { readonly type: "stored"; readonly stored: LaunchChoice }

export interface RunDecision extends Routing {
  readonly prompt: string
  readonly harness: string | undefined
  readonly provider: string | undefined
  readonly model: string | undefined
  readonly environmentId: VibestPlugin.Environment.Id
  readonly runtime: string | undefined
}

export interface Interface {
  readonly agent: (
    input: Omit<VibestPlugin.AgentChooseBefore, "agent" | "entry">,
    entry?: boolean,
  ) => Effect.Effect<string, SessionRefused | PluginsNotActive>
  readonly start: (
    input: StartInput,
    kind?: StartKind,
  ) => Effect.Effect<RunDecision, SessionRefused | PluginsNotActive | AgentNotFound>
  readonly guard: (event: VibestPlugin.ToolExecuteBefore) => Effect.Effect<string | undefined>
  readonly list: Effect.Effect<ReadonlyArray<PluginInfo>>
  readonly configProblems: Effect.Effect<ReadonlyArray<string>>
  readonly settled: Effect.Effect<boolean>
  readonly environment: (
    hook: EnvironmentHook,
    event: VibestPlugin.Environment.Info,
    runtime?: string,
  ) => Effect.Effect<{ readonly plugins: ReadonlyArray<string>; readonly notes: ReadonlyArray<PluginNote> }>
}

export interface Input {
  readonly plugin: string
  readonly activation: Hooks.Activation
  readonly options: VibestPlugin.PluginOptions
  readonly stats: Hooks.Stats
}

export type ContextFor = (input: Input) => VibestPlugin.Context

export class Service extends Context.Service<Service, Interface>()("@vibest/Plugins") {}
