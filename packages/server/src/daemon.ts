import { accepts, DAEMON_START_TIMEOUT, type HttpConnector, probe, stopByHand } from "@vibest/client/client"
import type { SocketConnector } from "@vibest/client/socket-connector"
import { App } from "@vibest/core/app"
import type { ReplayDiffers } from "@vibest/core/bus"
import type { DatabaseOpenFailed, SchemaMismatch } from "@vibest/core/database/schema.sql"
import { PlatformNode } from "@vibest/core/effect/platform"
import { Identity } from "@vibest/core/identity"
import type { InvalidDurableEvent } from "@vibest/schema/event"
import { randomId } from "@vibest/schema/id"
import { Layout, VibestCommand } from "@vibest/schema/layout"
import { LayerNode } from "@vibest/util/layer-node"
import { Clock, Deferred, Duration, Effect, FileSystem, Layer, Option, Schedule, type Scope, Schema } from "effect"
import { HttpServer } from "effect/http"

import { DaemonHandlers } from "./handlers/daemon.ts"
import { Observability } from "./observability.ts"
import * as Server from "./server.ts"
import { services } from "./services.ts"
import * as ShutdownDeadline from "./shutdown-deadline.ts"
import type { ShutdownHost } from "./shutdown-deadline.ts"
import * as Ui from "./ui.ts"

export * as Daemon from "./daemon.ts"

export const DaemonInfo = Schema.Struct({
  pid: Schema.Number,
  version: Schema.String,
  socket: Schema.String,
  startedAt: Schema.Number,
  instance: Schema.optional(Schema.String),
  command: Schema.optional(Schema.Array(Schema.String)),
  http: Schema.optional(Ui.UiEndpoint),
})

export type DaemonInfo = typeof DaemonInfo.Type

const DaemonInfoJson = Schema.fromJsonString(DaemonInfo)

export const readDaemonInfo = (file: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(file)).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(DaemonInfoJson)),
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
  readonly checkDatabase: (
    filename: string,
  ) => Effect.Effect<void, DatabaseOpenFailed | SchemaMismatch | InvalidDurableEvent | ReplayDiffers>
  readonly trimLog: (file: string) => Effect.Effect<void>
}

const HANDOFF_TIMEOUT = Duration.seconds(30)
const STOP_REPLY_GRACE = Duration.millis(200)

export const checkImport = (host: Host) =>
  Effect.gen(function* () {
    const layout = yield* Layout
    yield* host.checkDatabase(layout.database)
  })

export class DaemonLockUnavailable extends Schema.TaggedError<DaemonLockUnavailable>()("DaemonLockUnavailable", {
  message: Schema.String,
}) {}

export class DaemonNotAnswering extends Schema.TaggedError<DaemonNotAnswering>()("DaemonNotAnswering", {
  message: Schema.String,
}) {}

export class DaemonSocketInUse extends Schema.TaggedError<DaemonSocketInUse>()("DaemonSocketInUse", {
  message: Schema.String,
}) {}

export type Replacements = LayerNode.Replacements

export const run = (host: Host, replacements: Replacements, options: { readonly handoff?: boolean } = {}) =>
  Effect.gen(function* () {
    const layout = yield* Layout
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(layout.home, { recursive: true })
    const startTimeout = options.handoff ? HANDOFF_TIMEOUT : DAEMON_START_TIMEOUT

    type LockWait =
      | { readonly held: true; readonly write: (text: string) => Effect.Effect<void, LockFailed> }
      | { readonly held: false }

    const acquired = yield* host.lock(layout.daemonInfo).pipe(
      Effect.mapError(
        (e) =>
          new DaemonLockUnavailable({
            message: `cannot take vibestd's start lock ${layout.daemonInfo}: ${e.message}. Nothing was changed; check that file.`,
          }),
      ),
      Effect.flatMap(
        (writer): Effect.Effect<LockWait | undefined, never, SocketConnector.Service | HttpConnector.Service> => {
          if (writer) return Effect.succeed({ held: true, write: writer })

          if (options.handoff) return Effect.succeed(undefined)

          return probe(layout.socket).pipe(Effect.map((up) => (up ? { held: false } : undefined)))
        },
      ),
      Effect.repeat({
        until: (done) => done !== undefined,
        schedule: Schedule.jittered(Schedule.spaced("100 millis")),
      }),
      Effect.timeoutOrElse({
        duration: startTimeout,
        orElse: () =>
          Effect.fail(
            new DaemonNotAnswering({
              message: `another vibestd held ${layout.daemonInfo} for ${Duration.format(startTimeout)} without answering on ${layout.socket}. Nothing was changed; see vibestd.log and \`vibest status\`.`,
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
      return yield* new DaemonSocketInUse({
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

    const daemonInfoWritten = LayerNode.make({
      name: "vibest/DaemonInfoWritten",
      layer: Layer.effectDiscard(
        Effect.gen(function* () {
          const ui = yield* Ui.Service

          const info: DaemonInfo = {
            ...identity,
            version: app.version,
            socket: layout.socket,
            ...(Option.isSome(ui) && { http: ui.value }),
          }

          yield* acquired.write(Schema.encodeSync(DaemonInfoJson)(info)).pipe(Effect.orDie)
          yield* fs.remove(`${layout.home}/vibestd.lock`, { force: true }).pipe(Effect.ignore)
        }),
      ),
      deps: [Ui.node],
    })

    const httpServerAfterPid = LayerNode.make({
      service: HttpServer.HttpServer,
      layer: Layer.unwrap(Effect.map(Server.HttpServerLayer, (layer) => layer)),
      deps: [Server.httpServerLayer, daemonInfoWritten],
    })

    const daemonServer = LayerNode.make({
      name: "vibest/DaemonHttpServer",
      layer: Server.unixServerLayer,
      deps: [...Server.handlerDeps, httpServerAfterPid],
    })

    const daemonGraph = LayerNode.group([Identity.node, services, daemonServer, Ui.node])

    yield* Layer.build(
      LayerNode.compile(daemonGraph, {
        releases,
        replacements: [
          ...replacements,
          PlatformNode.layout.replace(Layer.succeed(Layout, layout)),
          DaemonHandlers.identityNode.replace(Layer.succeed(DaemonHandlers.Identity, identity)),
          DaemonHandlers.shutdownNode.replace(Layer.succeed(DaemonHandlers.Shutdown, shutdown)),
        ],
      }),
    )

    yield* fs.chmod(layout.socket, 0o600)
    yield* Effect.log(`vibestd listening on ${layout.socket}`)
    yield* Deferred.await(shutdown)
    yield* Effect.sleep(STOP_REPLY_GRACE)
  }).pipe(Effect.scoped, Effect.provide(Observability.layer))
