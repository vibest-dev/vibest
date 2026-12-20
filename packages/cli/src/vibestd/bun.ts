import os from "node:os"

import { BunHttpServer, BunRuntime } from "@effect/platform-bun"
import { Logging } from "@vibest/client/logging"
import { CodeModeRuntime } from "@vibest/codemode/service"
import { App } from "@vibest/core/app"
import { AttentionUi } from "@vibest/core/attention/ui"
import { CodeMode } from "@vibest/core/codemode"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Link } from "@vibest/core/environment/link"
import { Identity } from "@vibest/core/identity"
import { Mcp as CoreMcp } from "@vibest/core/mcp"
import { Builtins, builtinsNode, DefaultHarness, defaultHarnessNode, pluginLoaderNode } from "@vibest/core/plugin"
import { Processes } from "@vibest/core/runtime/processes"
import { Runtimes } from "@vibest/core/runtime/registry"
import { Mcp } from "@vibest/mcp/index"
import { McpOAuthCallback } from "@vibest/mcp/oauth-callback"
import * as McpOAuthCallbackNode from "@vibest/mcp/oauth-callback.node"
import { pre } from "@vibest/plugin-builtins"
import { diagnose, parseConfigText } from "@vibest/schema/config-file"
import { Rendered, renderError } from "@vibest/schema/guided-error"
import { EmbeddedAssets, Layout, VibestCommand } from "@vibest/schema/layout"
import { VibestApiTools } from "@vibest/server/codemode/vibest-api-tools"
import { Kind } from "@vibest/server/environment/kind"
import { Line } from "@vibest/server/environment/line"
import { Load } from "@vibest/server/environment/load"
import { HeapDump } from "@vibest/server/heap-dump"
import * as Serve from "@vibest/server/serve"
import * as Server from "@vibest/server/server"
import * as TcpListener from "@vibest/server/tcp-listener"
import { UpdateCheck } from "@vibest/server/update-check"
import { WebAssets } from "@vibest/server/web-assets"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Console, Duration, Effect, Exit, FileSystem, Layer, Option, type Runtime, Schema } from "effect"

import { updater } from "../update-check.ts"
import { VERSION } from "../version.ts"
import * as AttentionUiWorker from "./attention-ui.bun.ts"
import { materializeEmbedded } from "./embedded-assets.ts"
import { transport } from "./environment-transport.bun.ts"
import { layer as hostKind } from "./host-kind.ts"
import { layer as hostSample } from "./host-sample.ts"
import { hostId, selfCommand, server } from "./host.bun.ts"
import { httpServer, services } from "./platform.bun.ts"
import * as PluginLoaderBun from "./plugin-loader.bun.ts"
import { processes } from "./processes.bun.ts"
import { sqlite } from "./sqlite.bun.ts"
import { webFiles } from "./web-files.ts"

const dropEnv = (names: ReadonlyArray<string>) => {
  for (const name of names) delete process.env[name]
}

export const platformNode = LayerNode.make({ name: "@vibest/cli/Platform", layer: services, deps: [] })

export const replacements: LayerNode.Replacements = [
  PlatformNode.fileSystem.replace(platformNode),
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
  Line.environmentTransportNode.replace(Layer.succeed(Line.EnvironmentTransport, transport)),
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
  defaultHarnessNode.replace(
    LayerNode.make({
      name: "@vibest/cli/DefaultHarness",
      layer: Layer.effect(
        DefaultHarness,
        Effect.gen(function* () {
          const files = yield* FileSystem.FileSystem
          const layout = yield* Layout

          return files.readFileString(layout.config).pipe(
            Effect.flatMap((text) => Effect.try(() => diagnose(parseConfigText(text)).defaultHarness)),
            Effect.orElseSucceed(() => undefined),
          )
        }),
      ),
      deps: [PlatformNode.fileSystem, PlatformNode.layout],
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
  CodeMode.hostNode.replace(Layer.succeed(CodeMode.Host, () => CodeModeRuntime.make())),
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

  return yield* Serve.run(server, root)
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
