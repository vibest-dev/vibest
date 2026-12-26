import { PIPE_BASE } from "@vibest/client/pipe"
import { App } from "@vibest/core/app"
import { Environments } from "@vibest/core/environment/environments"
import type { Link } from "@vibest/core/environment/link"
import { PeerEvent } from "@vibest/core/environment/peer-event"
import { Identity } from "@vibest/core/identity"
import { onEnvironment } from "@vibest/core/project/info"
import { RemoteStore } from "@vibest/core/remote/store"
import { SessionStore } from "@vibest/core/session/store"
import { forwarded } from "@vibest/protocol/access"
import { EndpointNotFound, Forbidden, InvalidCaller, ProtocolRejected } from "@vibest/protocol/errors"
import { ProjectPage } from "@vibest/protocol/groups/project"
import { SessionPage } from "@vibest/protocol/groups/session"
import type { CallerIdentity } from "@vibest/protocol/middleware"
import { peerHeaders } from "@vibest/protocol/protocol"
import {
  Environment,
  EnvironmentIncompatible,
  EnvironmentUnavailable,
  EnvironmentNotFound,
} from "@vibest/schema/environment"
import { EventStream } from "@vibest/schema/event-stream"
import { HEADERS, ENVIRONMENT_ID_HEADER, SESSION_HEADER, VIA_HEADER } from "@vibest/schema/headers"
import { Issue } from "@vibest/schema/issue"
import { Session, SessionNotFound } from "@vibest/schema/session"
import { Context, Data, Effect, Option, Predicate, Schema, SchemaAST, Stream } from "effect"
import { HttpBody, HttpClientRequest, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import * as Headers from "effect/http/Headers"

import { checkProtocol, protocolRejected, reader, resolveCaller, userProject } from "../gates.ts"
import { Requests } from "../requests.ts"

export * as Forward from "./forward.ts"

const PROJECTED = new Set(["session.get", "session.list", "session.read", "project.list", "issue.get"])
const STREAMED = /text\/event-stream|ndjson/
const JSON_TYPE = /^application\/json(?:\s*;|$)/i

const REFUSALS = [
  Forbidden,
  InvalidCaller,
  ProtocolRejected,
  SessionNotFound,
  EnvironmentNotFound,
  EnvironmentUnavailable,
  EnvironmentIncompatible,
]

const Refusal = Schema.Union(REFUSALS)

type Refusal = typeof Refusal.Type

const STATUS = new Map(
  REFUSALS.map((refusal) => [refusal.identifier, SchemaAST.resolveAt<number>("httpApiStatus")(refusal.ast) ?? 500]),
)

const refused = (e: Refusal) =>
  HttpServerResponse.schemaJson(Refusal)(e, { status: STATUS.get(e._tag) ?? 500 }).pipe(Effect.orDie)

const utf8 = Option.liftThrowable((bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes))

const parsed = Schema.decodeOption(Schema.fromJsonString(Schema.Json))

const decodeResult = Schema.decodeUnknownEffect(Session.Result)

const decodeEventItem = Schema.decodeUnknownOption(Schema.toCodecJson(EventStream.Item))

const encodeEventItem = Schema.encodeSync(Schema.toCodecJson(EventStream.Item))

type Endpoint = NonNullable<Effect.Success<typeof Requests.endpoint>>

const DROPPED = new Set([
  ...HEADERS.filter((header) => !header.forwarded).map((header) => header.name),
  "host",
  "content-length",
  "connection",
])

const PASSED = (name: string) => !DROPPED.has(name)

const ANSWER_HEADERS = ["etag", "last-modified", "cache-control", "accept-ranges", "content-range"]

type CallerOf = (
  sessionStore: SessionStore.Interface,
  remoteStore: RemoteStore.Interface,
  request: HttpServerRequest.HttpServerRequest,
  method: string,
) => Effect.Effect<CallerIdentity, InvalidCaller | SessionNotFound>

const make = (callerOf: CallerOf) =>
  HttpRouter.middleware(
    Effect.gen(function* () {
      const environments = yield* Environments.Service
      const self = yield* Identity.Service
      const sessionStore = yield* SessionStore.Service
      const remoteStore = yield* RemoteStore.Service
      const { version } = yield* App.Service

      const projectResponse = (
        environmentId: Environment.Id,
        success: string,
        wire: Schema.Json,
        get: Effect.Effect<Session.Info | undefined>,
      ) =>
        Effect.gen(function* () {
          switch (success) {
            case "session.get": {
              const result = yield* Schema.decodeUnknownEffect(Session.Result)(wire)
              const [session] = yield* environments.viewSessions(environmentId, [result.session])

              return { ...result, session }
            }

            case "session.list": {
              const page = yield* Schema.decodeUnknownEffect(SessionPage)(wire)

              return { ...page, data: yield* environments.viewSessions(environmentId, page.data) }
            }

            case "issue.get": {
              const result = yield* Schema.decodeUnknownEffect(Issue.Result)(wire)

              return { ...result, sessions: yield* environments.viewSessions(environmentId, result.sessions) }
            }

            case "project.list": {
              const page = yield* Schema.decodeUnknownEffect(ProjectPage)(wire)

              return { ...page, data: page.data.map((info) => onEnvironment(info, environmentId)) }
            }

            case "session.read": {
              const screen = yield* Schema.decodeUnknownEffect(Session.Screen)(wire)
              const row = yield* get
              const shown = row === undefined ? undefined : (yield* environments.viewTerminals(environmentId, [row]))[0]

              return {
                ...screen,
                ...(shown?.terminal != null && { terminal: shown.terminal }),
                ...(shown?.view !== undefined && { view: shown.view }),
              }
            }
          }

          return wire
        })

      const localizeEventLine = (environmentId: Environment.Id, line: string) =>
        Effect.gen(function* () {
          const marker = "data:"
          const at = line.indexOf(marker)

          if (at < 0) return line
          const rest = line.slice(at + marker.length)
          const trimmed = rest.trim()

          if (trimmed === "") return line
          const item = Option.getOrUndefined(Option.flatMap(parsed(trimmed), decodeEventItem))

          if (item === undefined) return line
          const next = yield* PeerEvent.project(environments, environmentId, item)
          const space = rest.startsWith(" ") ? " " : ""

          return `${line.slice(0, at + marker.length)}${space}${JSON.stringify(encodeEventItem(next))}`
        })

      const answer = (
        environmentId: Environment.Id,
        endpoint: Endpoint,
        response: Link.Answer,
        get: Effect.Effect<Session.Info | undefined>,
      ) =>
        Effect.gen(function* () {
          const contentType = Option.getOrUndefined(Headers.get(response.headers, "content-type"))
          const { status } = response

          const headers = Object.fromEntries(
            ANSWER_HEADERS.flatMap((name) => {
              const value = Option.getOrUndefined(Headers.get(response.headers, name))

              return value === undefined ? [] : [[name, value]]
            }),
          )

          const options = { status, headers, ...(contentType !== undefined && { contentType }) }

          if (contentType !== undefined && STREAMED.test(contentType)) {
            if (status !== 200 || endpoint.identifier !== "event.subscribe")
              return HttpServerResponse.stream(response.stream, options)

            return HttpServerResponse.stream(
              response.stream.pipe(
                Stream.decodeText,
                Stream.splitLines,
                Stream.mapEffect((line) => localizeEventLine(environmentId, line)),
                Stream.map((line) => `${line}\n`),
                Stream.encodeText,
              ),
              options,
            )
          }

          const bytes = new Uint8Array(yield* response.arrayBuffer)

          if (
            status !== 200 ||
            !PROJECTED.has(endpoint.identifier) ||
            bytes.byteLength === 0 ||
            !JSON_TYPE.test(contentType ?? "")
          )
            return HttpServerResponse.uint8Array(bytes, options)

          const value = Option.flatMap(utf8(bytes), parsed)

          if (Option.isNone(value)) return HttpServerResponse.uint8Array(bytes, options)
          const shown = yield* projectResponse(environmentId, endpoint.identifier, value.value, get).pipe(Effect.orDie)

          return HttpServerResponse.text(JSON.stringify(shown), options)
        })

      const forward = (
        request: HttpServerRequest.HttpServerRequest,
        endpoint: Endpoint,
        environmentId: Environment.Id,
      ) =>
        Effect.gen(function* () {
          const method = endpoint.identifier
          const read = reader(request.headers)

          if (read(VIA_HEADER) !== undefined)
            return yield* new Forbidden({
              method,
              message: `${method} from another environment is not sent on to ${environmentId}`,
            })

          if (!forwarded(method))
            return yield* new Forbidden({
              method,
              message: `${method} runs only on the environment asked; it is not sent to ${environmentId}`,
            })

          const rejected = yield* checkProtocol(sessionStore, read, version)

          if (rejected !== undefined) return yield* protocolRejected(method, rejected)
          const caller = yield* callerOf(sessionStore, remoteStore, request, method)
          const session = Predicate.isTagged(caller, "Session") ? caller : undefined
          const project = Predicate.isTagged(caller, "Remote") ? undefined : caller.projectId
          const link = yield* environments.usable(environmentId, method)

          const body =
            request.method === "GET" || request.method === "HEAD"
              ? undefined
              : new Uint8Array(yield* request.arrayBuffer)

          const id = (yield* HttpRouter.RouteContext).params.sessionId

          const headers = {
            ...Object.fromEntries(Object.entries(request.headers).filter(([name]) => PASSED(name))),
            ...peerHeaders(self.id, { projectId: project, sessionId: session?.sessionId }),
          }

          const outgoing = HttpClientRequest.make(request.method === "HEAD" ? "HEAD" : endpoint.method)(
            `${PIPE_BASE}${request.url}`,
          ).pipe(
            HttpClientRequest.setHeaders(headers),
            body === undefined || body.byteLength === 0
              ? (r) => r
              : HttpClientRequest.setBody(HttpBody.uint8Array(new Uint8Array(body), request.headers["content-type"])),
          )

          const response = yield* link.forward(outgoing)

          const get = link
            .forward(
              HttpClientRequest.get(`${PIPE_BASE}/api/session/${encodeURIComponent(id ?? "")}`).pipe(
                HttpClientRequest.setHeaders(headers),
              ),
            )
            .pipe(
              Effect.flatMap((row) => (row.status === 200 ? row.json : Effect.succeed(undefined))),
              Effect.flatMap((row) =>
                row === undefined ? Effect.succeed(undefined) : Effect.map(decodeResult(row), (got) => got.session),
              ),
              Effect.orElseSucceed(() => undefined),
            )

          return yield* answer(environmentId, endpoint, response, get)
        })

      const handleForwarded = (
        effect: Effect.Effect<
          HttpServerResponse.HttpServerResponse,
          unknown,
          HttpServerRequest.HttpServerRequest | HttpRouter.RouteContext
        >,
        request: HttpServerRequest.HttpServerRequest,
        environmentId: string,
      ) =>
        Effect.gen(function* () {
          const endpoint = yield* Requests.endpoint

          if (endpoint === undefined)
            return HttpServerResponse.jsonUnsafe(
              new EndpointNotFound({ method: request.method, path: request.url.split("?", 1)[0]! }),
              { status: 404 },
            )
          const method = endpoint.identifier

          if (!Schema.is(Environment.Id)(environmentId))
            return yield* refused(
              new InvalidCaller({
                method,
                message: `${ENVIRONMENT_ID_HEADER} must be one environment UUID`,
              }),
            )

          if (method === "session.run")
            return yield* refused(
              new InvalidCaller({
                method,
                message: `Set environmentId in the session.run body, not ${ENVIRONMENT_ID_HEADER}`,
              }),
            )

          if (environmentId === self.id)
            return yield* Effect.provideService(
              effect,
              HttpServerRequest.HttpServerRequest,
              request.modify({ headers: Headers.remove(request.headers, ENVIRONMENT_ID_HEADER) }),
            )

          if (
            method === "session.send" &&
            request.headers[SESSION_HEADER] !== undefined &&
            request.headers[VIA_HEADER] === undefined
          )
            return yield* effect
          const routed = forward(request, endpoint, environmentId)

          return yield* (
            method === "experimental.environment.load"
              ? routed.pipe(
                  Effect.timeoutOrElse({
                    duration: "3 seconds",
                    orElse: () =>
                      Effect.fail(
                        new EnvironmentUnavailable({
                          environmentId,
                          status: "connected",
                          message: `${environmentId} did not answer in 3 s`,
                        }),
                      ),
                  }),
                )
              : routed
          ).pipe(Effect.catchIf(Schema.is(Refusal), refused))
        })

      return (effect) =>
        Effect.withFiber((fiber) => {
          const request = Context.getUnsafe(fiber.context, HttpServerRequest.HttpServerRequest)
          const environmentId = request.headers[ENVIRONMENT_ID_HEADER]

          return environmentId === undefined ? effect : handleForwarded(effect, request, environmentId)
        })
    }),
  )

export const middleware = make((sessionStore, remoteStore, request, method) =>
  resolveCaller(sessionStore, remoteStore, request.headers, method),
)

export const tcpMiddleware = make((_sessionStore, _remoteStore, request) =>
  Effect.succeed(Data.taggedEnum<CallerIdentity>().Tcp(userProject(reader(request.headers)))),
)
