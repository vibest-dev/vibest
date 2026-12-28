import { type Net } from "@vibest/cli/fakes/machines-fakes"
import { served } from "@vibest/cli/fakes/rpc-helpers"
import { httpServer } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders, connect } from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { withHeaders } from "@vibest/client/unix-http"
import { tempDirectory } from "@vibest/core/fakes/directory"
import { newUuid } from "@vibest/core/fakes/ids"
import { until } from "@vibest/core/fakes/observe"
import { Identity } from "@vibest/core/identity"
import type { Plugin } from "@vibest/plugin/builtin"
import { REMOTE_CALLS } from "@vibest/protocol/access"
import type { EventDeliveryFailed } from "@vibest/protocol/errors"
import { EventReaderGroup } from "@vibest/protocol/groups/event"
import { HarnessGroup } from "@vibest/protocol/groups/harness"
import { RemoteGroup } from "@vibest/protocol/groups/remote"
import { ServerGroup } from "@vibest/protocol/groups/server"
import {
  AdmissionMiddleware,
  DefectMiddleware,
  Caller,
  CallerMiddleware,
  ProtocolMiddleware,
  RemoteCallsMiddleware,
  SchemaErrorMiddleware,
  StableCallerMiddleware,
  StableSchemaErrorMiddleware,
} from "@vibest/protocol/middleware"
import { Environment, type EnvironmentUpgradeFailed } from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import type { Runtime } from "@vibest/schema/runtime"
import type { Server } from "@vibest/schema/server"
import { Iroh } from "@vibest/server/environment/iroh"
import { CallerGuardsLive } from "@vibest/server/gates"
import { Effect, Layer, Schema, Stream } from "effect"
import { Etag, HttpPlatform, HttpRouter, type HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"

export const irohOver =
  (net: Net, host: string): Iroh.Bind["Service"] =>
  () =>
    Effect.succeed({
      publicKey: "a".repeat(64),
      relay: Effect.succeed("https://relay.example/"),
      tailscale: Effect.succeed([]),
      incoming: Stream.never,
      connect: ({ publicKey }, protocol) =>
        net
          .transport()([host, "connect"])
          .pipe(
            Effect.map(({ socket, exited }) => ({
              publicKey,
              protocol,
              socket: Effect.succeed(socket),
              closed: Effect.map(exited, ({ stderr }) => ({ refused: false, message: stderr })),
              refuse: () => Effect.void,
            })),
            Effect.mapError((e) => new Iroh.IrohFailed({ message: e.message })),
          ),
    })

export const makeStack = (net: Net, plugins: ReadonlyArray<Plugin.Plugin> = [], iroh?: Iroh.Bind["Service"]) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      served({ transport: net.transport(), plugins, ...(iroh !== undefined && { iroh }) }),
    )

    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideContext(effect, context)
    const layout = yield* run(Layout)
    const raw = yield* connect(layout.socket)
    const cli = <A, E>(effect: Effect.Effect<A, E>) => withHeaders(effect, cliHeaders())

    return { context, run, layout, raw, cli, id: (yield* run(Identity.Service)).id }
  })

const decodeJson = Schema.decodeUnknownSync(Schema.Json)

const FakeRemoteApi = HttpApi.make("fake-remote")
  .add(ServerGroup)
  .add(RemoteGroup)
  .add(EventReaderGroup)
  .add(HarnessGroup)

export const fakeRemoteSocket = (options: {
  readonly generation?: number | undefined
  readonly version: string
  readonly upgrade?: (input: Server.UpgradeInput) => Effect.Effect<void, EnvironmentUpgradeFailed>
  readonly hello?: Effect.Effect<void>
  readonly events?: boolean
  readonly lacks?: string
  readonly runtimes?: () => ReadonlyArray<Runtime.Status>
  readonly id?: string
  readonly subscribe?: (id: Environment.Id) => Stream.Stream<unknown, EventDeliveryFailed>
  readonly harness?: (name: string) => HttpServerResponse.HttpServerResponse
}) =>
  Effect.gen(function* () {
    const dir = yield* tempDirectory("vibest-fake-remote-")
    const socket = `${dir}/remote.sock`
    const remoteId = Environment.Id.make(options.id ?? newUuid())

    const serverHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.server", (handlers) =>
      handlers
        .handle("server.ping", () =>
          Effect.succeed({
            version: options.version,
            ...(options.generation !== undefined && { generation: options.generation }),
            remote: [...REMOTE_CALLS].filter(
              (op) => op !== options.lacks && (options.events === true || op !== "event.subscribe"),
            ),
          }),
        )
        .handle("server.stop", () => Effect.die("unused"))
        .handle("server.upgrade", ({ payload }) =>
          Effect.as((options.upgrade ?? (() => Effect.die("unused")))(payload), { version: payload.version }),
        )
        .handle("experimental.server.concurrency", () => Effect.die("unused"))
        .handle("experimental.server.requests", () => Effect.die("unused")),
    )

    const remoteHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.remote", (handlers) =>
      handlers
        .handle("remote.hello", () =>
          Effect.andThen(
            options.hello ?? Effect.void,
            Effect.sync(() => ({
              environmentId: remoteId,
              name: "legacy-box",
              version: options.version,
              runtimes: options.runtimes?.() ?? [],
            })),
          ),
        )
        .handle("remote.outbox", () => Effect.succeed(Stream.never))
        .handle("remote.ack", () => Effect.void)
        .handle("remote.run", () => Effect.die("unused"))
        .handle("remote.link", () => Effect.die("unused"))
        .handle("remote.unlink", () => Effect.die("unused")),
    )

    const eventHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.event", (handlers) =>
      handlers.handle("event.subscribe", () =>
        Effect.succeed(
          options.subscribe ? Stream.map(options.subscribe(remoteId), (item) => decodeJson(item)) : Stream.never,
        ),
      ),
    )

    const harnessHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.harness", (handlers) =>
      handlers
        .handle("harness.list", () => Effect.die("unused"))
        .handle("harness.get", ({ params }) =>
          options.harness === undefined ? Effect.die("unused") : Effect.succeed(options.harness(params.harness)),
        )
        .handle("harness.models", () => Effect.die("unused"))
        .handle("experimental.harness.setup", () => Effect.die("unused"))
        .handle("experimental.harness.install", () => Effect.die("unused")),
    )

    const noopMiddleware = Layer.mergeAll(
      Layer.succeed(AdmissionMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(ProtocolMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(RemoteCallsMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(DefectMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(SchemaErrorMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(StableSchemaErrorMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(CallerMiddleware, (httpEffect) =>
        Effect.provideService(httpEffect, Caller, { _tag: "Cli" as const }),
      ),
      Layer.succeed(StableCallerMiddleware, (httpEffect) =>
        Effect.provideService(httpEffect, Caller, { _tag: "Cli" as const }),
      ),
    )

    const apiLayer = HttpApiBuilder.layer(FakeRemoteApi).pipe(
      Layer.provide(Layer.mergeAll(serverHandlers, remoteHandlers, eventHandlers, harnessHandlers)),
      Layer.provide(CallerGuardsLive),
      Layer.provide(noopMiddleware),
    )

    const server = HttpRouter.serve(apiLayer).pipe(
      Layer.provide(httpServer(socket)),
      Layer.provide(Layer.merge(HttpPlatform.layer, Etag.layerWeak)),
    )

    yield* Effect.forkScoped(Layer.launch(server))
    yield* until(
      Effect.flatMap(SocketConnector.Service, (dial) =>
        dial(socket).pipe(
          Effect.scoped,
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ),
      ),
      (ready) => ready,
    )

    return { socket, remoteId }
  })
