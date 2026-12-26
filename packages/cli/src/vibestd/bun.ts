import os from "node:os"

import { BunHttpServer, BunRuntime } from "@effect/platform-bun"
import { App } from "@vibest/core/app"
import { AttentionUi } from "@vibest/core/attention/ui"
import { CodeMode } from "@vibest/core/codemode"
import { Config } from "@vibest/core/config"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Link } from "@vibest/core/environment/link"
import { Identity } from "@vibest/core/identity"
import { LoginShell } from "@vibest/core/login-shell"
import { Mcp as CoreMcp } from "@vibest/core/mcp"
import { Builtins, builtinsNode, Defaults, defaultsNode, pluginLoaderNode } from "@vibest/core/plugin"
import { Processes } from "@vibest/core/runtime/processes"
import { Runtimes } from "@vibest/core/runtime/registry"
import { WorkflowScript } from "@vibest/core/workflow"
import { McpOAuthCallback } from "@vibest/mcp/oauth-callback"
import * as McpOAuthCallbackNode from "@vibest/mcp/oauth-callback.node"
import { McpService as Mcp } from "@vibest/mcp/service"
import { pre } from "@vibest/plugin-builtins"
import { Rendered, renderError } from "@vibest/schema/guided-error"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import { VibestApiTools } from "@vibest/server/codemode/vibest-api-tools"
import { Iroh } from "@vibest/server/environment/iroh"
import { Kind } from "@vibest/server/environment/kind"
import { Line } from "@vibest/server/environment/line"
import { Load } from "@vibest/server/environment/load"
import { Ssh } from "@vibest/server/environment/ssh"
import { HeapDump } from "@vibest/server/heap-dump"
import { Logging } from "@vibest/server/logging"
import * as Serve from "@vibest/server/serve"
import * as Server from "@vibest/server/server"
import * as TcpListener from "@vibest/server/tcp-listener"
import { UpdateCheck } from "@vibest/server/update-check"
import { Upgrade } from "@vibest/server/upgrade"
import { WebAssets } from "@vibest/server/web-assets"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, ConfigProvider, Console, Duration, Effect, Exit, Layer, Option, type Runtime, Schema } from "effect"

import { updater } from "../update-check.ts"
import { upgrader } from "../upgrade.ts"
import { VERSION } from "../version.ts"
import * as AttentionUiWorker from "./attention-ui.bun.ts"
import { materializeEmbedded } from "./embedded-assets.ts"
import { layer as hostKind } from "./host-kind.ts"
import { layer as hostSample } from "./host-sample.ts"
import { hostId, selfCommand, server } from "./host.bun.ts"
import { bind } from "./iroh.bun.ts"
import { httpServer, services } from "./platform.bun.ts"
import * as PluginLoaderBun from "./plugin-loader.bun.ts"
import { processes } from "./processes.bun.ts"
import { sqlite } from "./sqlite.bun.ts"
import { spawn } from "./ssh-spawn.bun.ts"
import { webFiles } from "./web-files.ts"

const dropEnv = (names: ReadonlyArray<string>) => {
  for (const name of names) delete process.env[name]
}

export const platformNode = LayerNode.make({ name: "@vibest/cli/Platform", layer: services, deps: [] })

export const replacements: LayerNode.Replacements = [
  PlatformNode.fileSystem.replace(platformNode),
  PlatformNode.fileExecutable.replace(platformNode),
  PlatformNode.path.replace(platformNode),
  PlatformNode.digest.replace(platformNode),
  PlatformNode.secureRandom.replace(platformNode),
  PlatformNode.childProcessSpawner.replace(platformNode),
  PlatformNode.fetch.replace(platformNode),
  PlatformNode.sqlClientLayer.replace(
    LayerNode.make({
      name: "@vibest/cli/Sqlite",
      layer: Layer.unwrap(
        Effect.map(Layout, (layout) => Layer.succeed(PlatformNode.SqlClientLayer, sqlite(layout.database))),
      ),
      deps: [PlatformNode.layout],
    }),
  ),
  Ssh.spawnNode.replace(Layer.succeed(Ssh.Spawn, spawn)),
  Iroh.bindNode.replace(Layer.succeed(Iroh.Bind, bind)),
  Link.node.replace(Line.node),
  pluginLoaderNode.replace(PluginLoaderBun.layer),
  builtinsNode.replace(
    LayerNode.make({
      name: "@vibest/cli/Builtins",
      layer: Layer.effect(
        Builtins,
        Effect.flatMap(Layout, (layout) => pre(layout.home)),
      ),
      deps: [platformNode, PlatformNode.layout],
    }),
  ),
  defaultsNode.replace(
    LayerNode.make({
      name: "@vibest/cli/Defaults",
      layer: Layer.effect(
        Defaults,
        Effect.map(Config.Service, (config) => config.current),
      ),
      deps: [Config.node],
    }),
  ),
  Runtimes.hostEnvNode.replace(Layer.succeed(Runtimes.HostEnv, { drop: dropEnv })),
  Processes.processPlatformNode.replace(Layer.succeed(Processes.ProcessPlatform, processes)),
  McpOAuthCallback.node.replace(McpOAuthCallbackNode.layer),
  Server.httpServerLayer.replace(
    LayerNode.make({
      name: "@vibest/cli/HttpServer/Unix",
      layer: Layer.unwrap(
        Effect.map(Layout, (layout) => Layer.succeed(Server.HttpServerLayer, httpServer(layout.socket))),
      ),
      deps: [PlatformNode.layout],
    }),
  ),
  TcpListener.listenerLayer.replace(
    Layer.succeed(
      TcpListener.ListenerLayer,
      BunHttpServer.layerServer({
        hostname: "127.0.0.1",
        port: 0,
        idleTimeout: 0,
        gracefulShutdownTimeout: Duration.zero,
      }),
    ),
  ),
  WebAssets.node.replace(WebAssets.filesNode(webFiles)),
  Identity.hostFactsNode.replace(
    Layer.succeed(Identity.HostFacts, { name: os.hostname(), id: hostId, pid: process.pid }),
  ),
  Kind.hostKindNode.replace(
    LayerNode.make({
      service: Kind.HostKind,
      layer: hostKind,
      deps: [PlatformNode.fileSystem, PlatformNode.childProcessSpawner],
    }),
  ),
  Load.hostSampleNode.replace(
    LayerNode.make({
      service: Load.HostSample,
      layer: hostSample,
      deps: [PlatformNode.fileSystem, PlatformNode.childProcessSpawner],
    }),
  ),
  CoreMcp.node.replace(Mcp.node),
  CodeMode.hostNode.replace(
    Layer.succeed(CodeMode.Host, () =>
      Effect.promise(() => import("@vibest/codemode/service")).pipe(
        Effect.flatMap(({ CodeModeRuntime }) => CodeModeRuntime.make()),
      ),
    ),
  ),
  WorkflowScript.node.replace(
    Layer.effect(
      WorkflowScript.Service,
      Effect.gen(function* () {
        const runtime = yield* Effect.cached(Effect.promise(() => import("@vibest/codemode/workflow")))

        return {
          check: (code) => Effect.map(runtime, ({ WorkflowRuntime }) => WorkflowRuntime.check(code)),
          run: (code, start) => Effect.flatMap(runtime, ({ WorkflowRuntime }) => WorkflowRuntime.run(code, start)),
        }
      }),
    ),
  ),
  AttentionUi.compilerNode.replace(AttentionUiWorker.layer),
  VibestApiTools.httpConnectorNode.replace(platformNode),
  CodeMode.builtinToolsNode.replace(VibestApiTools.node),
  HeapDump.snapshotNode.replace(
    Layer.succeed(HeapDump.Snapshot, () => new Uint8Array(Bun.generateHeapSnapshot("v8", "arraybuffer"))),
  ),
]

const root = [
  ...replacements,
  App.node.replace(Layer.succeed(App.Service, { version: VERSION })),
  UpdateCheck.node.replace(
    LayerNode.make({
      service: UpdateCheck.Service,
      layer: Layer.effect(UpdateCheck.Service, updater),
      deps: [PlatformNode.childProcessSpawner],
    }),
  ),
  Upgrade.node.replace(
    LayerNode.make({
      service: Upgrade.Service,
      layer: Layer.effect(Upgrade.Service, upgrader),
      deps: [PlatformNode.childProcessSpawner, PlatformNode.fileSystem, PlatformNode.layout],
    }),
  ),
]

const printFailure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapCause((cause) => {
      if (Cause.hasInterruptsOnly(cause)) return Effect.void
      const error = Cause.findErrorOption(cause)

      if (Option.isNone(error)) return Console.error(Cause.pretty(cause))
      const e = error.value

      return Console.error(
        Option.match(Schema.decodeUnknownOption(Rendered)(e), { onNone: () => String(e), onSome: renderError }),
      )
    }),
  )

const teardown: Runtime.Teardown = (exit, onExit) => {
  if (Exit.isSuccess(exit)) return onExit(0)

  if (Cause.hasInterruptsOnly(exit.cause)) return onExit(130)
  onExit(1)
}

const serverLog = Layer.unwrap(
  Effect.gen(function* () {
    return Logging.layer((yield* Layout).log)
  }),
)

const foreground = Effect.gen(function* () {
  const layout = yield* Layout

  yield* Effect.sync(() => materializeEmbedded(layout.home))
  yield* Console.log(`vibestd log: ${layout.log}`)

  const path = yield* LoginShell.path
  yield* Effect.sync(() => {
    process.env.PATH = path
  })

  return yield* Serve.run(server, root).pipe(
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv()),
  )
})

export const run = () =>
  BunRuntime.runMain(
    foreground.pipe(
      Effect.provideService(EmbeddedAssets, materializeEmbedded),
      Effect.provide(serverLog),
      Effect.provide(Layout.layer),
      Effect.provideService(VibestCommand, selfCommand),
      printFailure,
      Effect.provide(services),
    ),
    { disableErrorReporting: true, teardown },
  )
