import { App } from "@vibest/core/app"
import { PlatformNode } from "@vibest/core/effect/platform"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden, ProtocolRejected, ServerStopping, Unauthorized } from "@vibest/protocol/errors"
import {
  Caller,
  CallerMiddleware,
  type CallerIdentity,
  ProtocolMiddleware,
  StableCallerMiddleware,
} from "@vibest/protocol/middleware"
import { protocolMismatch } from "@vibest/protocol/protocol"
import { AUTHORIZATION_HEADER, bearerToken, HEADERS, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { PROTOCOL } from "@vibest/schema/version"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Data, Effect, Layer, Option, Predicate, Schema, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { Hex } from "effect/encoding"
import {
  Etag,
  Headers,
  HttpBody,
  HttpMiddleware,
  HttpPlatform,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import type { ServeError } from "effect/http/HttpServerError"
import * as NetAddress from "effect/net/NetAddress"

import { Devices } from "./devices.ts"
import { Forward } from "./environment/forward.ts"
import { Relay } from "./environment/relay.ts"
import { EventFeed } from "./event-feed.ts"
import { AdmissionLive, DefectLive, CallerGuardsLive, reader, RemoteCallsLive, userProject } from "./gates.ts"
import * as Listing from "./listing.ts"
import { frameworkResponseLayer } from "./middleware/framework-response.ts"
import { schemaErrorLayer } from "./middleware/schema-error.ts"
import * as AnswerSpill from "./middleware/spill.ts"
import { Requests } from "./requests.ts"
import { errorResponseLogger, handlerDeps, handlersCore } from "./server.ts"
import { WebAssets } from "./web-assets.ts"
import { Web } from "./web.ts"

const KEPT_STANDARD = ["content-type", "accept", "range", "if-range", "if-none-match"]

const TCP_KEPT = HEADERS.filter((header) => header.tcp && header.name !== AUTHORIZATION_HEADER).map(
  (header) => header.name,
)

export const Endpoint = Schema.Struct({
  url: Schema.String,
  port: Schema.Number,
  token: Schema.String,
  protocol: Schema.Number,
})

export type Endpoint = typeof Endpoint.Type

export class Service extends Context.Service<Service, Endpoint>()("@vibest/server/TcpListener") {}

const Callers = Data.taggedEnum<CallerIdentity>()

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
>()("@vibest/server/ListenerLayer") {}

export const listenerLayer = LayerNode.unbound(ListenerLayer)

const listener = Layer.unwrap(
  Effect.gen(function* () {
    const listen = yield* ListenerLayer
    const random = yield* SecureRandom.SecureRandom
    const devices = yield* Devices.Service
    const assets = yield* WebAssets.Service
    const token = Hex.encode(yield* random.randomBytes(32))
    const stored = yield* devices.port
    let closing = false
    let port = 0

    const authLayer = HttpRouter.middleware(
      (effect) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest
          const url = new URL(`http://127.0.0.1${request.url}`)

          if (url.pathname === Web.ENTER) yield* HttpMiddleware.withLoggerDisabled(Effect.void)
          const method = `${request.method} ${url.pathname}`

          if (closing) return HttpServerResponse.jsonUnsafe(new ServerStopping({ method }), { status: 503 })

          const read = (name: string) => Option.getOrUndefined(Headers.get(request.headers, name))
          const door = Web.doorOf(read, port, devices.tailnet())
          const bearer = bearerToken(read(AUTHORIZATION_HEADER))
          const own = Web.onLoopback(read) && Devices.sameToken(token, bearer)
          const sent = bearer ?? (door === undefined ? undefined : request.cookies[door.cookie])

          const device =
            own || door === undefined || sent === undefined ? undefined : yield* devices.admit(sent, door.via)

          const admitted = Web.admission({
            method: request.method,
            path: url.pathname,
            port,
            door,
            read,
            bearer: own || (device !== undefined && bearer !== undefined),
            cookie: device !== undefined && bearer === undefined,
          })

          if (admitted.type === "refused") {
            const answer =
              admitted.status === 403
                ? HttpServerResponse.jsonUnsafe(new Forbidden({ method, message: admitted.message }), { status: 403 })
                : HttpServerResponse.jsonUnsafe(new Unauthorized({ message: admitted.message }), {
                    status: 401,
                    headers: { "www-authenticate": "Bearer" },
                  })

            return Web.isPage(request.method, url.pathname) ? Web.secured(answer) : answer
          }

          const answered = (response: HttpServerResponse.HttpServerResponse) => {
            if (device === undefined) return response

            const kept =
              device.renewed && bearer === undefined && door !== undefined
                ? Web.withCookie(door, sent!)(response)
                : response

            return Predicate.isTagged(kept.body, "Stream")
              ? HttpServerResponse.setBodyKeepHeaders(
                  kept,
                  HttpBody.stream(
                    kept.body.stream.pipe(Stream.interruptWhen(devices.signedOut(device.deviceId))),
                    kept.body.contentType,
                    kept.body.contentLength,
                  ),
                )
              : kept
          }

          if (admitted.type === "page" && door !== undefined)
            return yield* Web.page(
              {
                method: request.method,
                path: url.pathname,
                query: HttpServerRequest.searchParamsFromURL(url),
                read,
                door,
                signedIn: device !== undefined,
              },
              devices,
              assets,
            ).pipe(Effect.map(answered))

          const kept: Array<readonly [string, string]> = []

          for (const name of [...TCP_KEPT, ...KEPT_STANDARD]) {
            const val = Option.getOrUndefined(Headers.get(request.headers, name))

            if (val !== undefined) kept.push([name, val])
          }

          return yield* effect.pipe(
            Effect.provideService(
              HttpServerRequest.HttpServerRequest,
              request.modify({ headers: Headers.fromInput(kept) }),
            ),
            Effect.provideService(Devices.CurrentDoor, door?.via),
            Effect.map(answered),
          )
        }),
      { global: true },
    )

    const apiRoutes = HttpApiBuilder.layer(VibestApi, { openapiPath: "/openapi.json" }).pipe(
      Layer.provide(handlersCore),
      Layer.provide(CallerGuardsLive),
      Layer.provide(CallerMiddlewareLive),
      Layer.provide(ProtocolMiddlewareLive),
      Layer.provide(AdmissionLive),
      Layer.provide(DefectLive),
      Layer.provide(RemoteCallsLive),
      Layer.provide(schemaErrorLayer),
      Layer.merge(authLayer),
      Layer.merge(frameworkResponseLayer),
      Layer.provide(Forward.tcpMiddleware.combine(AnswerSpill.tcpMiddleware).combine(Requests.matched).layer),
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

        port = server.address.port
        yield* devices.listen(port)

        return {
          url: `http://127.0.0.1:${port}`,
          port,
          token,
          protocol: PROTOCOL,
        }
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
      Layer.provide(
        listen(stored).pipe(
          Layer.catchCause(() =>
            Layer.unwrap(
              Effect.as(
                Effect.logWarning(`port ${stored} is taken; the web UI and the Tailscale address move`),
                listen(0),
              ),
            ),
          ),
        ),
      ),
    )
  }),
)

export const layer = listener.pipe(
  Layer.provide(Layer.merge(EventFeed.layer.pipe(Layer.provideMerge(Listing.layer)), Relay.layer)),
)

export const node = LayerNode.make({
  service: Service,
  layer: listener,
  deps: [...handlerDeps, listenerLayer, WebAssets.node, PlatformNode.secureRandom],
})
