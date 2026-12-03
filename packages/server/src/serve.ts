import { accepts, SERVER_START_TIMEOUT, type HttpConnector, probe, stopByHand } from "@vibest/client/client"
import { LogRedaction } from "@vibest/client/logging"
import type { SocketConnector } from "@vibest/client/socket-connector"
import { App } from "@vibest/core/app"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Identity } from "@vibest/core/identity"
import { Credential } from "@vibest/core/provider/credential"
import { Secret } from "@vibest/core/secret/secret"
import { SecretStore } from "@vibest/core/secret/store"
import { randomId } from "@vibest/schema/id"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Deferred, Duration, Effect, FileSystem, Layer, Option, Schedule, type Scope, Schema } from "effect"

import { server } from "./app.ts"
import { ServerHandlers } from "./handlers/server.ts"
import { Observability } from "./observability.ts"
import * as ShutdownDeadline from "./shutdown-deadline.ts"
import type { ShutdownHost } from "./shutdown-deadline.ts"
import * as Ui from "./ui.ts"

export * as Serve from "./serve.ts"

export const ServerInfo = Schema.Struct({
  pid: Schema.Number,
  version: Schema.String,
  socket: Schema.String,
  startedAt: Schema.Number,
  instance: Schema.optional(Schema.String),
  command: Schema.optional(Schema.Array(Schema.String)),
  http: Schema.optional(Ui.UiEndpoint),
})

export type ServerInfo = typeof ServerInfo.Type

const ServerInfoJson = Schema.fromJsonString(ServerInfo)

export const readServerInfo = (file: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(file)).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(ServerInfoJson)),
    Effect.option,
  )

export class LockFailed extends Schema.TaggedError<LockFailed>()("LockFailed", {
  file: Schema.String,
  message: Schema.String,
}) {}

export interface Host extends ShutdownHost {
  readonly lock: (
    file: string,
  ) => Effect.Effect<((text: string) => Effect.Effect<void, LockFailed>) | undefined, LockFailed, Scope.Scope>
  readonly trimLog: (file: string) => Effect.Effect<void>
}

const STOP_REPLY_GRACE = Duration.millis(200)

export class ServerLockUnavailable extends Schema.TaggedError<ServerLockUnavailable>()("ServerLockUnavailable", {
  message: Schema.String,
}) {}

export class ServerNotAnswering extends Schema.TaggedError<ServerNotAnswering>()("ServerNotAnswering", {
  message: Schema.String,
}) {}

export class ServerSocketInUse extends Schema.TaggedError<ServerSocketInUse>()("ServerSocketInUse", {
  message: Schema.String,
}) {}

export type Replacements = LayerNode.Replacements

export const run = (host: Host, replacements: Replacements) =>
  Effect.gen(function* () {
    const layout = yield* Layout
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(layout.home, { recursive: true })

    type LockWait =
      | { readonly held: true; readonly write: (text: string) => Effect.Effect<void, LockFailed> }
      | { readonly held: false }

    const acquired = yield* host.lock(layout.serverInfo).pipe(
      Effect.mapError(
        (e) =>
          new ServerLockUnavailable({
            message: `cannot take vibestd's start lock ${layout.serverInfo}: ${e.message}. Nothing was changed; check that file.`,
          }),
      ),
      Effect.flatMap(
        (writer): Effect.Effect<LockWait | undefined, never, SocketConnector.Service | HttpConnector.Service> => {
          if (writer) return Effect.succeed({ held: true, write: writer })

          return probe(layout.socket).pipe(Effect.map((up) => (up ? { held: false } : undefined)))
        },
      ),
      Effect.repeat({
        until: (done) => done !== undefined,
        schedule: Schedule.jittered(Schedule.spaced("100 millis")),
      }),
      Effect.timeoutOrElse({
        duration: SERVER_START_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new ServerNotAnswering({
              message: `another vibestd held ${layout.serverInfo} for ${Duration.format(SERVER_START_TIMEOUT)} without answering on ${layout.socket}. Nothing was changed; see vibestd.log and \`vibest server status\`.`,
            }),
          ),
      }),
    )

    if (acquired === undefined || !acquired.held)
      return yield* Effect.log(`vibestd is already running on ${layout.socket}`)

    const inUse = (yield* probe(layout.socket).pipe(Effect.repeat({ until: (up) => up, times: 2 })))
      ? "answers Ping (an vibestd that takes no start lock, from an older vibest)"
      : (yield* accepts(layout.socket))
        ? "accepts connections but does not answer Ping"
        : undefined

    if (inUse)
      return yield* new ServerSocketInUse({
        message: `something on ${layout.socket} ${inUse}; it was left running. ${stopByHand(layout.socket, undefined)}`,
      })
    yield* host.trimLog(layout.log)
    yield* fs.remove(layout.socket, { force: true })
    yield* fs.remove(`${layout.home}/vibest-http.sock`, { force: true }).pipe(Effect.ignore)
    yield* fs.remove(`${layout.home}/vibest-ws.json`, { force: true }).pipe(Effect.ignore)

    const facts = yield* Identity.HostFacts.pipe(
      Effect.provide(LayerNode.compile(Identity.hostFactsNode, { replacements })),
    )

    const app = yield* App.Service.pipe(Effect.provide(LayerNode.compile(App.node, { replacements })))

    const identity = {
      pid: facts.pid,
      instance: randomId(),
      command: yield* VibestCommand,
      startedAt: yield* Clock.currentTimeMillis,
    }

    const shutdown = yield* Deferred.make<void>()
    const releases = new LayerNode.Releases()
    yield* ShutdownDeadline.install(host, releases, shutdown)

    const serverInfoWritten = LayerNode.make({
      name: "vibest/ServerInfoWritten",
      layer: Layer.effectDiscard(
        Effect.gen(function* () {
          const ui = yield* Ui.Service

          const info: ServerInfo = {
            ...identity,
            version: app.version,
            socket: layout.socket,
            ...(Option.isSome(ui) && { http: ui.value }),
          }

          yield* acquired.write(Schema.encodeSync(ServerInfoJson)(info)).pipe(Effect.orDie)
          yield* fs.remove(`${layout.home}/vibestd.lock`, { force: true }).pipe(Effect.ignore)
        }),
      ),
      deps: [Ui.node],
    })

    const withLayout = [...replacements, PlatformNode.layout.replace(Layer.succeed(Layout, layout))]

    const vault = yield* Effect.all({
      store: SecretStore.Service,
      credentials: Credential.Service,
      secret: Secret.Service,
    }).pipe(
      Effect.provide(
        LayerNode.compile(LayerNode.group([SecretStore.node, Credential.node, Secret.node]), {
          replacements: withLayout,
        }),
      ),
    )

    yield* Layer.build(
      LayerNode.compile(server(serverInfoWritten), {
        releases,
        replacements: [
          ...withLayout,
          SecretStore.node.replace(Layer.succeed(SecretStore.Service, vault.store)),
          Credential.node.replace(Layer.succeed(Credential.Service, vault.credentials)),
          Secret.node.replace(Layer.succeed(Secret.Service, vault.secret)),
          ServerHandlers.identityNode.replace(Layer.succeed(ServerHandlers.Identity, identity)),
          ServerHandlers.shutdownNode.replace(Layer.succeed(ServerHandlers.Shutdown, shutdown)),
        ],
      }),
    ).pipe(Effect.provideService(LogRedaction, vault.secret.redact))

    yield* fs.chmod(layout.socket, 0o600)
    yield* Effect.log(`vibestd listening on ${layout.socket}`)
    yield* Deferred.await(shutdown).pipe(Effect.provideService(LogRedaction, vault.secret.redact))
    yield* Effect.sleep(STOP_REPLY_GRACE)
  }).pipe(Effect.scoped, Effect.provide(Observability.layer))
