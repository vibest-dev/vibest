import { agentsLayer } from "@vibest/cli/fakes/agents"
import { memoryPluginHost } from "@vibest/cli/fakes/plugin-host"
import { Config } from "@vibest/core/config"
import { Admission } from "@vibest/core/dispatch/admission"
import { testIdentity } from "@vibest/core/fakes/db"
import { harnessesLayer, runtimesLayer, subscriptionsLayer } from "@vibest/core/fakes/harnesses"
import { Builtins, type Candidate, makeHost, type PluginLoader, Plugins } from "@vibest/core/plugin"
import { Hooks } from "@vibest/core/plugin/hooks"
import * as PluginHost from "@vibest/core/plugin/host"
import { Layout } from "@vibest/schema/layout"
import { Context, type Duration, Effect, Layer, type Schema } from "effect"

export const candidate = (
  source: string,
  revision: string,
  plugin: Candidate["plugin"],
  options: Schema.JsonObject = {},
): Candidate => ({ source, revision, options, plugin })

export const event = {
  directory: "/r",
  agent: "general",
  parentSessionId: undefined,
  prompt: "p",
  harness: undefined,
  provider: undefined,
  model: undefined,
  environmentId: testIdentity.id,
  runtime: undefined,
  parentRuntime: undefined,
  harnesses: [
    { harnessId: "pi", binary: "pi", status: { type: "available" as const }, listing: { type: "pending" as const } },
    {
      harnessId: "claude",
      binary: "claude",
      status: { type: "available" as const },
      listing: { type: "pending" as const },
    },
    { harnessId: "agy", binary: "agy", status: { type: "available" as const }, listing: { type: "pending" as const } },
  ],
}

export const host = <A, E>(
  f: (host: Effect.Success<ReturnType<typeof PluginHost.withContexts>>) => Effect.Effect<A, E>,
  timeout?: Duration.Input,
) =>
  makeHost(timeout === undefined ? {} : { timeout }).pipe(
    Effect.flatMap(PluginHost.withContexts),
    Effect.flatMap(f),
    Effect.scoped,
    Effect.provide(subscriptionsLayer),
    Effect.provide(harnessesLayer()),
    Effect.provide(runtimesLayer),
    Effect.provide(agentsLayer),
    Effect.provide(memoryPluginHost),
    Effect.provide(Hooks.layer),
  )

export const supervise = (dir: string, loader: Layer.Layer<PluginLoader>, builtins: ReadonlyArray<Candidate>) =>
  Layer.mergeAll(Plugins.layer, PluginHost.layer).pipe(
    Layer.provideMerge(
      Layer.effect(
        Plugins.Activation,
        Effect.map(makeHost(), (host) => ({ host, opened: host.holdNow() })),
      ),
    ),
    Layer.provide(loader),
    Layer.provide(Layer.succeed(Builtins, builtins)),
    Layer.provide(Config.layer),
    Layer.provide(subscriptionsLayer),
    Layer.provide(harnessesLayer()),
    Layer.provide(Layer.effect(Layout, Layout.make(dir))),
    Layer.provide(runtimesLayer),
    Layer.provide(agentsLayer),
    Layer.provide(memoryPluginHost),
    Layer.provide(Hooks.layer),
    Layer.provide(Admission.layer),
    Layer.build,
    Effect.map(Context.get(Plugins.Service)),
  )
