import { App } from "@vibest/core/app"
import { PluginLoader, pluginLoaderNode } from "@vibest/core/plugin"
import { VibestApi } from "@vibest/protocol/api"
import { ProtocolRejected, UnauthorizedError } from "@vibest/protocol/errors"
import {
  Caller,
  CallerMiddleware,
  type CallerIdentity,
  ProtocolMiddleware,
  StableCallerMiddleware,
} from "@vibest/protocol/middleware"
import {
  MACHINE_HEADER,
  PROJECT_HEADER,
  PROTOCOL_HEADER,
  protocolMismatch,
  TOKEN_HEADER,
} from "@vibest/protocol/protocol"
import { Layout } from "@vibest/schema/layout"
import { PROTOCOL } from "@vibest/schema/version"
import { LayerNode } from "@vibest/util/layer-node"
import { Config, Context, Data, Effect, FileSystem, Layer, Option, Schema } from "effect"
import { Hex } from "effect/encoding"
import { Etag, Headers, HttpPlatform, HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import type { ServeError } from "effect/http/HttpServerError"
import * as NetAddress from "effect/net/NetAddress"

import { AdmissionLive, CallerGuardsLive, reader, RemoteCallsLive, userProject } from "./gates.ts"
import * as Listing from "./listing.ts"
import { Forward } from "./machine/forward.ts"
import { RemoteWatch } from "./machine/remote-watch.ts"
import { defectResponseLayer } from "./middleware/defect-response.ts"
import { schemaErrorLayer } from "./middleware/schema-error.ts"
import { Requests } from "./requests.ts"
import { errorResponseLogger, handlerDeps, handlersCore } from "./server.ts"
import { WatchFeed } from "./watch-feed.ts"

export const Endpoint = Schema.Struct({
  url: Schema.String,
  port: Schema.Number,
  token: Schema.String,
  protocol: Schema.Number,
})

export type Endpoint = typeof Endpoint.Type

export class Service extends Context.Service<Service, Option.Option<Endpoint>>()("vibest/TcpListener") {}

const ConfigFile = Schema.Struct({
  tcpListener: Schema.optional(Schema.Boolean),
})

const decodeConfig = Schema.decodeUnknownOption(ConfigFile)
const Callers = Data.taggedEnum<CallerIdentity>()

declare const crypto: { readonly getRandomValues: (bytes: Uint8Array) => Uint8Array }

const textEncoder = new TextEncoder()

const randomHex = (byteLength: number): string => Hex.encode(crypto.getRandomValues(new Uint8Array(byteLength)))

const tokenMatches = (expected: Uint8Array, candidate: string | undefined): boolean => {
  if (candidate === undefined) return false
  const actual = textEncoder.encode(candidate)

  if (actual.length !== expected.length) return false
  let diff = 0

  for (let i = 0; i < expected.length; i++) {
    diff |= (expected[i] ?? 0) ^ (actual[i] ?? 0)
  }

  return diff === 0
}

const isDisabledEnv = (value: string) => {
  const normalized = value.trim().toLowerCase()

  return normalized === "0" || normalized === "false"
}

const enabled = Effect.gen(function* () {
  const env = yield* Config.option(Config.String("VIBEST_TCP_LISTENER")).pipe(Effect.orElseSucceed(() => Option.none()))

  if (Option.isSome(env) && isDisabledEnv(env.value)) return false

  const layout = yield* Layout
  const fs = yield* FileSystem.FileSystem
  const loader = yield* PluginLoader

  const text = yield* fs.readFileString(layout.config).pipe(Effect.option)

  if (Option.isNone(text)) return true

  const parsed = yield* Effect.try(() => loader.parseJsonc(text.value)).pipe(Effect.option)

  if (Option.isNone(parsed)) return true

  const decoded = decodeConfig(parsed.value)

  if (Option.isSome(decoded) && decoded.value.tcpListener === false) return false

  return true
})

export const ProtocolMiddlewareLive = Layer.effect(
  ProtocolMiddleware,
  Effect.gen(function* () {
    const { version } = yield* App.Service

    return ProtocolMiddleware.of((effect, { endpoint }) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const sent = Option.getOrUndefined(Headers.get(request.headers, PROTOCOL_HEADER))

        if (sent === String(PROTOCOL)) return yield* effect

        return yield* new ProtocolRejected({
          ...protocolMismatch(sent === undefined ? undefined : Number(sent), PROTOCOL, version, undefined),
          method: endpoint.identifier,
          callerProtocol: sent ?? null,
        })
      }),
    )
  }),
)

const tcpCaller = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) =>
    Effect.provideService(effect, Caller, Callers.Tcp(userProject(reader(request.headers)))),
  )

export const CallerMiddlewareLive = Layer.mergeAll(
  Layer.succeed(CallerMiddleware, CallerMiddleware.of(tcpCaller)),
  Layer.succeed(StableCallerMiddleware, StableCallerMiddleware.of(tcpCaller)),
)

export class ListenerLayer extends Context.Service<
  ListenerLayer,
  (port: number) => Layer.Layer<HttpServer.HttpServer, ServeError>
>()("vibest/ListenerLayer") {}

export const listenerLayer = LayerNode.unbound(ListenerLayer)

const listener = Layer.unwrap(
  Effect.gen(function* () {
    if (!(yield* enabled)) {
      return Layer.succeed(Service, Option.none())
    }

    const listen = yield* ListenerLayer
    const layout = yield* Layout
    const fs = yield* FileSystem.FileSystem
    const portFile = `${layout.home}/vibestd.port`

    const remembered = yield* fs.readFileString(portFile).pipe(
      Effect.map((text) => Number(text.trim())),
      Effect.option,
      Effect.map(Option.filter((port) => Number.isInteger(port) && port > 0)),
    )

    const bound = Option.match(remembered, {
      onNone: () => listen(0),
      onSome: (port) => listen(port).pipe(Layer.catchCause(() => listen(0))),
    })

    const token = randomHex(32)
    const expectedToken = textEncoder.encode(token)
    let closing = false

    const authLayer = HttpRouter.middleware(
      (effect) =>
        Effect.gen(function* () {
          if (closing) return HttpServerResponse.jsonUnsafe({ error: "server shutting down" }, { status: 503 })

          const request = yield* HttpServerRequest.HttpServerRequest

          if (Option.isSome(Headers.get(request.headers, "origin")))
            return HttpServerResponse.jsonUnsafe({ error: "browser origin refused" }, { status: 403 })

          const provided = Option.getOrUndefined(Headers.get(request.headers, TOKEN_HEADER))

          if (!tokenMatches(expectedToken, provided))
            return HttpServerResponse.jsonUnsafe(new UnauthorizedError({ message: "invalid vibest-token" }), {
              status: 401,
            })

          const kept: Array<readonly [string, string]> = []

          for (const name of [PROTOCOL_HEADER, PROJECT_HEADER, MACHINE_HEADER, "content-type", "accept"]) {
            const val = Option.getOrUndefined(Headers.get(request.headers, name))

            if (val !== undefined) kept.push([name, val])
          }

          return yield* effect.pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              request.modify({ headers: Headers.fromInput(kept) }),
            ),
          )
        }),
      { global: true },
    )

    const apiRoutes = HttpApiBuilder.layer(VibestApi).pipe(
      Layer.provide(handlersCore),
      Layer.provide(CallerGuardsLive),
      Layer.provide(CallerMiddlewareLive),
      Layer.provide(ProtocolMiddlewareLive),
      Layer.provide(AdmissionLive),
      Layer.provide(RemoteCallsLive),
      Layer.provide(schemaErrorLayer),
      Layer.merge(authLayer),
      Layer.merge(defectResponseLayer),
      Layer.merge(Forward.tcpLayer),
    )

    const endpoint = Layer.effect(
      Service,
      Effect.gen(function* () {
        const server = yield* HttpServer.HttpServer

        if (!NetAddress.isInetAddress(server.address) || server.address.address.toString() !== "127.0.0.1") {
          return yield* Effect.die(new Error("the TCP listener must bind 127.0.0.1"))
        }

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            closing = true
          }),
        )

        const port = server.address.port
        yield* fs.writeFileString(portFile, String(port)).pipe(Effect.orDie)

        return Option.some({
          url: `http://127.0.0.1:${port}`,
          port,
          token,
          protocol: PROTOCOL,
        })
      }),
    )

    const serve = Layer.effectDiscard(
      Effect.gen(function* () {
        const memoMap = yield* Layer.makeMemoMap
        const app = yield* HttpRouter.toHttpEffect(apiRoutes).pipe(Effect.provideService(Layer.CurrentMemoMap, memoMap))
        yield* HttpServer.serveEffect(errorResponseLogger(Requests.counted(app)))
      }),
    )

    return endpoint.pipe(
      Layer.provideMerge(serve),
      Layer.provide(Layer.merge(HttpPlatform.layer, Etag.layerWeak)),
      Layer.provide(bound),
    )
  }),
)

export const layer = listener.pipe(
  Layer.provide(Layer.merge(WatchFeed.layer.pipe(Layer.provideMerge(Listing.layer)), RemoteWatch.layer)),
)

export const node = LayerNode.make({
  service: Service,
  layer: listener,
  deps: [...handlerDeps, pluginLoaderNode, listenerLayer],
})
