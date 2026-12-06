import { Agents } from "@vibest/core/agent/registry"
import { Admission } from "@vibest/core/dispatch/admission"
import { Builtins, type Candidate, makeHost, type PluginLoader, Plugins } from "@vibest/core/plugin"
import { Hooks } from "@vibest/core/plugin/hooks"
import { Layout } from "@vibest/schema/layout"
import { memoryPluginHost } from "@vibest/testkit/bun"
import { harnessesLayer, runtimesLayer, subscriptionsLayer } from "@vibest/testkit/harnesses"
import { Context, type Duration, Effect, Layer, type Schema } from "effect"

export const candidate = (
  source: string,
  revision: string,
  plugin: Candidate["plugin"],
  options: Schema.JsonObject = {},
): Candidate => ({ source, revision, options, plugin })

export const event = {
  project: "/r",
  agent: "general",
  parentSessionId: undefined,
  prompt: "p",
  harness: undefined,
  provider: undefined,
  model: undefined,
  machine: { id: "local" },
  runtime: undefined,
  parentRuntime: undefined,
  machines: [],
  harnesses: [
    { harness: "pi", available: true },
    { harness: "claude", available: true },
    { harness: "cursor", available: true },
  ],
}

export const host = <A, E>(
  f: (host: Effect.Success<ReturnType<typeof makeHost>>) => Effect.Effect<A, E>,
  timeout?: Duration.Input,
) =>
  makeHost(timeout === undefined ? {} : { timeout }).pipe(
    Effect.flatMap(f),
    Effect.scoped,
    Effect.provide(subscriptionsLayer),
    Effect.provide(harnessesLayer()),
    Effect.provide(runtimesLayer),
    Effect.provide(Agents.layer),
    Effect.provide(memoryPluginHost),
    Effect.provide(Hooks.layer),
  )

export const supervise = (dir: string, loader: Layer.Layer<PluginLoader>, builtins: ReadonlyArray<Candidate>) =>
  Plugins.layer.pipe(
    Layer.provide(loader),
    Layer.provide(Layer.succeed(Builtins, builtins)),
    Layer.provide(subscriptionsLayer),
    Layer.provide(harnessesLayer()),
    Layer.provide(Layer.effect(Layout, Layout.make(dir))),
    Layer.provide(runtimesLayer),
    Layer.provide(Agents.layer),
    Layer.provide(memoryPluginHost),
    Layer.provide(Hooks.layer),
    Layer.provide(Admission.layer),
    Layer.build,
    Effect.map(Context.get(Plugins.Service)),
  )
