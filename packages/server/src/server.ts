import { Agents } from "@vibest/core/agent/registry"
import { App } from "@vibest/core/app"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Identity } from "@vibest/core/identity"
import { Processes } from "@vibest/core/runtime/processes"
import { WorktreeLocation } from "@vibest/core/worktree/location"
import { VibestApi } from "@vibest/protocol/api"
import type { CallerMiddleware, ProtocolMiddleware, StableCallerMiddleware } from "@vibest/protocol/middleware"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"
import { Etag, HttpMiddleware, HttpPlatform, HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import type { ServeError } from "effect/http/HttpServerError"

import { Devices } from "./devices.ts"
import { Forward } from "./environment/forward.ts"
import { Kind } from "./environment/kind.ts"
import { Relay } from "./environment/relay.ts"
import { EventFeed } from "./event-feed.ts"
import {
  AdmissionLive,
  type CallerOf,
  DefectLive,
  CallerGuardsLive,
  CallerMiddlewareLive,
  ProtocolMiddlewareLive,
  RemoteCallsLive,
  unixCallerOf,
} from "./gates.ts"
import { AgentHandler } from "./handlers/agent.ts"
import { AttentionHandler } from "./handlers/attention.ts"
import { AutomationHandler } from "./handlers/automation.ts"
import * as CallerChecks from "./handlers/caller.ts"
import { CodeModeHandler } from "./handlers/codemode.ts"
import { CommandHandler } from "./handlers/command.ts"
import { CredentialHandler } from "./handlers/credential.ts"
import { DebugHandler } from "./handlers/debug.ts"
import { DeviceHandler } from "./handlers/device.ts"
import { EnvironmentHandler } from "./handlers/environment.ts"
import { EventHandler } from "./handlers/event.ts"
import { FsHandler } from "./handlers/fs.ts"
import { GenerateHandler } from "./handlers/generate.ts"
import { HarnessHandler } from "./handlers/harness.ts"
import { HookHandler } from "./handlers/hook.ts"
import { InboxHandler } from "./handlers/inbox.ts"
import { IntegrationHandler } from "./handlers/integration.ts"
import { IssueHandler } from "./handlers/issue.ts"
import { McpHandler } from "./handlers/mcp.ts"
import { PersonSession } from "./handlers/person-session.ts"
import { PluginHandler } from "./handlers/plugin.ts"
import { ProjectHandler } from "./handlers/project.ts"
import { RemoteHandler, routingLayer } from "./handlers/remote.ts"
import { RuntimeHandler } from "./handlers/runtime.ts"
import { SecretHandler } from "./handlers/secret.ts"
import { ServerHandler, ServerHandlers } from "./handlers/server.ts"
import { SessionHandler } from "./handlers/session.ts"
import { UsageHandler } from "./handlers/usage.ts"
import { VcsHandler } from "./handlers/vcs.ts"
import { WebHandler } from "./handlers/web.ts"
import { WorkflowHandler } from "./handlers/workflow.ts"
import { WorktreeHandler } from "./handlers/worktree.ts"
import { HeapDump } from "./heap-dump.ts"
import * as Listing from "./listing.ts"
import { frameworkResponseLayer } from "./middleware/framework-response.ts"
import { redactResponseLayer } from "./middleware/redact-response.ts"
import { schemaErrorLayer } from "./middleware/schema-error.ts"
import * as AnswerSpill from "./middleware/spill.ts"
import { Requests } from "./requests.ts"
import { services } from "./services.ts"
import { Stop } from "./stop.ts"
import { UpdateCheck } from "./update-check.ts"
import { Upgrade } from "./upgrade.ts"
import { WebLogin } from "./web-login.ts"

export * as Server from "./server.ts"

export const handlersCore = Layer.mergeAll(
  ServerHandler,
  ProjectHandler,
  SessionHandler,
  InboxHandler,
  HookHandler,
  WorktreeHandler,
  AgentHandler,
  HarnessHandler,
  RuntimeHandler,
  PluginHandler,
  McpHandler,
  CodeModeHandler,
  CommandHandler,
  AutomationHandler,
  WorkflowHandler,
  IntegrationHandler,
  CredentialHandler,
  SecretHandler,
  GenerateHandler,
  IssueHandler,
  AttentionHandler,
  UsageHandler,
  EnvironmentHandler,
  RemoteHandler,
  EventHandler,
  DebugHandler,
  FsHandler,
  VcsHandler,
  WebHandler,
  DeviceHandler,
).pipe(
  Layer.provide(PersonSession.layer.pipe(Layer.provideMerge(routingLayer), Layer.provideMerge(CallerChecks.layer))),
)

export const listenerFeeds = Layer.merge(EventFeed.layer.pipe(Layer.provideMerge(Listing.layer)), Relay.layer)

export const platformLayer = Layer.merge(HttpPlatform.layer, Etag.layerWeak)

export const apiRoutes = <R1, E1, R2, E2>(options: {
  readonly caller: Layer.Layer<CallerMiddleware | StableCallerMiddleware, E1, R1>
  readonly protocol: Layer.Layer<ProtocolMiddleware, E2, R2>
  readonly callerOf: CallerOf
}) =>
  HttpApiBuilder.layer(VibestApi, { openapiPath: "/openapi.json" }).pipe(
    Layer.provide(handlersCore),
    Layer.provide(CallerGuardsLive),
    Layer.provide(options.caller),
    Layer.provide(AdmissionLive),
    Layer.provide(DefectLive),
    Layer.provide(options.protocol),
    Layer.provide(RemoteCallsLive),
    Layer.provide(schemaErrorLayer),
    Layer.provide(
      Forward.middleware(options.callerOf).combine(AnswerSpill.middleware(options.callerOf)).combine(Requests.matched)
        .layer,
    ),
  )

const unixRoutes = apiRoutes({
  caller: CallerMiddlewareLive,
  protocol: ProtocolMiddlewareLive,
  callerOf: unixCallerOf,
}).pipe(Layer.merge(frameworkResponseLayer), Layer.merge(redactResponseLayer))

export const errorResponseLogger = HttpMiddleware.make((app) =>
  HttpMiddleware.logger(
    Effect.tap(app, (response) =>
      response.status < 400 ? HttpMiddleware.withLoggerDisabled(Effect.void) : Effect.void,
    ),
  ),
)

const unixServerLayer = HttpRouter.serve(unixRoutes, {
  disableLogger: true,
  disableListenLog: true,
  middleware: (app) => errorResponseLogger(Requests.counted(app)),
}).pipe(Layer.provide(platformLayer))

export const layer = unixServerLayer.pipe(Layer.provide(listenerFeeds))

export class HttpServerLayer extends Context.Service<HttpServerLayer, Layer.Layer<HttpServer.HttpServer, ServeError>>()(
  "@vibest/server/HttpServerLayer",
) {}

export const httpServerLayer = LayerNode.unbound(HttpServerLayer)

export const handlerDeps = [
  services,
  Agents.node,
  ServerHandlers.identityNode,
  Kind.hostKindNode,
  Processes.node,
  Stop.shutdownNode,
  UpdateCheck.node,
  Upgrade.node,
  HeapDump.node,
  WebLogin.node,
  Devices.node,
  App.node,
  Identity.node,
  WorktreeLocation.node,
  PlatformNode.childProcessSpawner,
  PlatformNode.fileSystem,
  PlatformNode.layout,
  PlatformNode.path,
] as const

export const makeNode = <E = never>(beforeListen?: LayerNode.Graph<never, E>) => {
  const server = LayerNode.make({
    service: HttpServer.HttpServer,
    layer: Layer.unwrap(Effect.map(HttpServerLayer, (layer) => layer)),
    deps: beforeListen ? [httpServerLayer, beforeListen] : [httpServerLayer],
  })

  return LayerNode.make({
    name: "@vibest/server/HttpServer",
    layer: unixServerLayer,
    deps: [...handlerDeps, server],
  })
}

export const node = makeNode()
