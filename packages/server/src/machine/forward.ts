import { PIPE_BASE } from "@vibest/client/pipe"
import { App } from "@vibest/core/app"
import { Identity } from "@vibest/core/identity"
import { Address } from "@vibest/core/machine/address"
import type { Link } from "@vibest/core/machine/link"
import { Machines } from "@vibest/core/machine/machines"
import { PeerEvent } from "@vibest/core/machine/peer-event"
import { onMachine } from "@vibest/core/project/info"
import { RemoteStore } from "@vibest/core/remote/store"
import { SessionStore } from "@vibest/core/session/store"
import { forwarded } from "@vibest/protocol/access"
import { Forbidden, InvalidCaller, ProtocolRejected } from "@vibest/protocol/errors"
import { ProjectPage } from "@vibest/protocol/groups/project"
import { SessionLog, SessionPage } from "@vibest/protocol/groups/session"
import type { CallerIdentity } from "@vibest/protocol/middleware"
import { peerHeaders } from "@vibest/protocol/protocol"
import { EventStream } from "@vibest/schema/event-stream"
import { HEADERS, MACHINE_HEADER, VIA_HEADER } from "@vibest/schema/headers"
import { address, isSessionReference, parseAddress, SessionReference } from "@vibest/schema/id"
import { Issue } from "@vibest/schema/issue"
import { Machine, MachineIncompatible, MachineUnavailable, MachineNotFound } from "@vibest/schema/machine"
import { HandoffRefused, Session, SessionNotFound } from "@vibest/schema/session"
import { Data, Effect, Option, Predicate, Record, Schema, SchemaAST, Stream } from "effect"
import { HttpBody, HttpClientRequest, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import * as Headers from "effect/http/Headers"

import { checkProtocol, protocolRejected, reader, resolveCaller, userProject } from "../gates.ts"
import { Requests } from "../requests.ts"

export * as Forward from "./forward.ts"

const STREAMED = /text\/event-stream|ndjson/
const JSON_TYPE = /^application\/json(?:\s*;|$)/i

const REFUSALS = [
  Forbidden,
  InvalidCaller,
  ProtocolRejected,
  SessionNotFound,
  MachineNotFound,
  MachineUnavailable,
  MachineIncompatible,
  HandoffRefused,
]

const Refusal = Schema.Union(REFUSALS)

type Refusal = typeof Refusal.Type

const STATUS = new Map(
  REFUSALS.map((refusal) => [refusal.identifier, SchemaAST.resolveAt<number>("httpApiStatus")(refusal.ast) ?? 500]),
)

const refused = (e: Refusal) =>
  HttpServerResponse.schemaJson(Refusal)(e, { status: STATUS.get(e._tag) ?? 500 }).pipe(Effect.orDie)

const decoded = Option.liftThrowable(decodeURIComponent)

const utf8 = Option.liftThrowable((bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes))

const parsed = Schema.decodeOption(Schema.fromJsonString(Schema.Json))

const decodeResult = Schema.decodeUnknownEffect(Session.Result)

const decodeEventItem = Schema.decodeUnknownOption(Schema.toCodecJson(EventStream.Item))

const encodeEventItem = Schema.encodeSync(Schema.toCodecJson(EventStream.Item))

const isAddress = Schema.is(SessionReference)

const referenceFields = (schema: Schema.Top | undefined) => {
  if (schema === undefined) return new Set<string>()
  const ast = SchemaAST.toType(schema.ast)

  return SchemaAST.isObjects(ast)
    ? new Set(ast.propertySignatures.filter((prop) => isSessionReference(prop.type)).map((prop) => String(prop.name)))
    : new Set<string>()
}

type Endpoint = NonNullable<ReturnType<typeof Requests.endpointOf>>

export const target = (method: string, url: string, header: string | undefined) => {
  const endpoint = Requests.endpointOf(method, url)
  const at = url.indexOf("?")
  const path = at < 0 ? url : url.slice(0, at)
  const query = at < 0 ? "" : url.slice(at + 1)
  const named = new Set(header === undefined || header === "" ? [] : [header])
  const params = referenceFields(endpoint?.params)
  const queries = referenceFields(endpoint?.query)
  const template = endpoint?.path.split("/") ?? []

  const plain = (value: string) => {
    const text = Option.getOrElse(decoded(value), () => value)

    if (!isAddress(text)) return value
    const parsedAddress = parseAddress(text)

    if (parsedAddress.machine === undefined) return value
    named.add(parsedAddress.machine)

    return encodeURIComponent(parsedAddress.id)
  }

  const segments = path.split("/").map((segment, index) => {
    const token = template[index]

    return token !== undefined && token.startsWith(":") && params.has(token.slice(1)) ? plain(segment) : segment
  })

  const pairs =
    query === ""
      ? []
      : query.split("&").map((pair) => {
          const eq = pair.indexOf("=")

          if (eq < 0) return pair
          const key = pair.slice(0, eq)

          return queries.has(key) ? `${key}=${plain(pair.slice(eq + 1))}` : pair
        })

  const [machine, ...others] = named

  return machine === undefined
    ? undefined
    : { machine, others, url: `${segments.join("/")}${pairs.length === 0 ? "" : `?${pairs.join("&")}`}` }
}

const DROPPED = new Set([
  ...HEADERS.filter((header) => !header.forwarded).map((header) => header.name),
  "host",
  "content-length",
  "connection",
])

const PASSED = (name: string) => !DROPPED.has(name)

type CallerOf = (
  sessionStore: SessionStore.Interface,
  remoteStore: RemoteStore.Interface,
  request: HttpServerRequest.HttpServerRequest,
  method: string,
) => Effect.Effect<CallerIdentity, InvalidCaller | SessionNotFound>

const make = (callerOf: CallerOf) =>
  HttpRouter.middleware(
    Effect.gen(function* () {
      const machines = yield* Machines.Service
      const self = yield* Identity.Service
      const sessionStore = yield* SessionStore.Service
      const remoteStore = yield* RemoteStore.Service
      const { version } = yield* App.Service

      const localized = <A>(name: string, codec: Schema.Codec<A, unknown>, wire: Schema.Json) =>
        Address.project(sessionStore, name, Schema.decodeUnknownEffect(codec)(wire))

      const projectResponse = <A>(
        name: Machine.Name,
        success: string | undefined,
        codec: Schema.Codec<A, unknown>,
        wire: Schema.Json,
        get: Effect.Effect<Session.Info | undefined>,
      ) =>
        Effect.gen(function* () {
          switch (success) {
            case "session.get": {
              const result = yield* localized(name, Session.Result, wire)
              const [session] = yield* machines.viewSessions(name, [result.session])

              return { ...result, session }
            }

            case "session.list": {
              const page = yield* localized(name, SessionPage, wire)

              return { ...page, data: yield* machines.viewSessions(name, page.data) }
            }

            case "issue.get": {
              const result = yield* localized(name, Issue.Result, wire)

              return { ...result, sessions: yield* machines.viewSessions(name, result.sessions) }
            }

            case "experimental.session.log": {
              const page = yield* Schema.decodeUnknownEffect(SessionLog)(wire)

              return { ...page, data: yield* Address.localizedStored(sessionStore, name, page.data) }
            }

            case "project.list": {
              const page = yield* localized(name, ProjectPage, wire)

              return { ...page, data: page.data.map((info) => onMachine(info, name)) }
            }

            case "session.status": {
              const statuses = yield* localized(name, Session.Statuses, wire)

              return Record.map(statuses, (status) => ({ ...status, machine: name }))
            }

            case "session.read": {
              const screen = yield* Schema.decodeUnknownEffect(Session.Screen)(wire)
              const row = yield* get
              const shown = row === undefined ? undefined : (yield* machines.viewTerminals(name, [row]))[0]

              return {
                ...screen,
                ...(shown?.terminal != null && { terminal: shown.terminal }),
                ...(shown?.view !== undefined && { view: shown.view }),
              }
            }
          }

          return yield* Schema.encodeEffect(codec)(yield* localized(name, codec, wire))
        })

      const localizeEventLine = (name: Machine.Name, line: string) =>
        Effect.gen(function* () {
          const marker = "data:"
          const at = line.indexOf(marker)

          if (at < 0) return line
          const rest = line.slice(at + marker.length)
          const trimmed = rest.trim()

          if (trimmed === "") return line
          const item = Option.getOrUndefined(Option.flatMap(parsed(trimmed), decodeEventItem))

          if (item === undefined) return line
          const next = yield* PeerEvent.project(machines, sessionStore, name, item)
          const space = rest.startsWith(" ") ? " " : ""

          return `${line.slice(0, at + marker.length)}${space}${JSON.stringify(encodeEventItem(next))}`
        })

      const answer = (
        name: Machine.Name,
        endpoint: Endpoint,
        response: Link.Answer,
        get: Effect.Effect<Session.Info | undefined>,
      ) =>
        Effect.gen(function* () {
          const contentType = Option.getOrUndefined(Headers.get(response.headers, "content-type"))
          const { status } = response
          const options = { status, ...(contentType !== undefined && { contentType }) }

          if (contentType !== undefined && STREAMED.test(contentType)) {
            if (status !== 200 || endpoint.identifier !== "event.subscribe")
              return HttpServerResponse.stream(response.stream, options)

            return HttpServerResponse.stream(
              response.stream.pipe(
                Stream.decodeText,
                Stream.splitLines,
                Stream.mapEffect((line) => localizeEventLine(name, line)),
                Stream.map((line) => `${line}\n`),
                Stream.encodeText,
              ),
              options,
            )
          }

          const bytes = new Uint8Array(yield* response.arrayBuffer)
          const codec = endpoint.responses.get(status)

          if (codec === undefined || bytes.byteLength === 0 || !JSON_TYPE.test(contentType ?? ""))
            return HttpServerResponse.uint8Array(bytes, options)

          const value = Option.flatMap(utf8(bytes), parsed)

          if (Option.isNone(value)) return HttpServerResponse.uint8Array(bytes, options)
          const success = status === 200 ? endpoint.identifier : undefined
          const shown = yield* projectResponse(name, success, codec, value.value, get).pipe(Effect.orDie)

          return HttpServerResponse.text(JSON.stringify(shown), options)
        })

      const named = (id: string, raw: Uint8Array) =>
        Effect.gen(function* () {
          const sent = JSON.parse(new TextDecoder().decode(raw))

          return new TextEncoder().encode(JSON.stringify({ ...sent, actor: yield* remoteStore.sessionActorOf(id) }))
        })

      const handedOff = (machine: string, id: string, raw: Uint8Array) =>
        Effect.gen(function* () {
          const { machine: to, ...rest } = JSON.parse(new TextDecoder().decode(raw))

          if (to !== undefined && to !== machine)
            return yield* new HandoffRefused({
              sessionId: address(machine, id),
              message: `${address(machine, id)} runs on ${machine}; a handoff to another machine is not supported yet`,
            })

          return new TextEncoder().encode(JSON.stringify(rest))
        })

      const forward = (
        request: HttpServerRequest.HttpServerRequest,
        endpoint: Endpoint,
        at: { machine: string; url: string },
      ) =>
        Effect.gen(function* () {
          const method = endpoint.identifier
          const read = reader(request.headers)

          if (read(VIA_HEADER) !== undefined)
            return yield* new Forbidden({
              method,
              message: `${method} from another machine is not sent on to ${at.machine}`,
            })

          if (!forwarded(method))
            return yield* new Forbidden({
              method,
              message: `${method} runs only on the machine asked; it is not sent to ${at.machine}`,
            })

          const rejected = yield* checkProtocol(sessionStore, read, version)

          if (rejected !== undefined) return yield* protocolRejected(method, rejected)
          const caller = yield* callerOf(sessionStore, remoteStore, request, method)
          const session = Predicate.isTagged(caller, "Session") ? caller : undefined
          const project = Predicate.isTagged(caller, "Remote") ? undefined : caller.projectId
          const link = yield* machines.usable(at.machine, method)

          const raw =
            request.method === "GET" || request.method === "HEAD"
              ? undefined
              : new Uint8Array(yield* request.arrayBuffer)

          const id = at.url.split(/[/?]/)[3] ?? ""

          const body =
            raw === undefined
              ? raw
              : method === "session.send" && session !== undefined
                ? yield* named(session.sessionId, raw)
                : method === "session.handoff"
                  ? yield* handedOff(at.machine, id, raw)
                  : raw

          const headers = {
            ...Object.fromEntries(Object.entries(request.headers).filter(([name]) => PASSED(name))),
            ...peerHeaders(self.id, { projectId: project, sessionId: session?.sessionId }),
          }

          const outgoing = HttpClientRequest.make(endpoint.method)(`${PIPE_BASE}${at.url}`).pipe(
            HttpClientRequest.setHeaders(headers),
            body === undefined || body.byteLength === 0
              ? (r) => r
              : HttpClientRequest.setBody(HttpBody.uint8Array(new Uint8Array(body), request.headers["content-type"])),
          )

          const response = yield* link.forward(outgoing)

          const get = link
            .forward(
              HttpClientRequest.get(`${PIPE_BASE}/api/session/${id}`).pipe(HttpClientRequest.setHeaders(headers)),
            )
            .pipe(
              Effect.flatMap((row) => (row.status === 200 ? row.json : Effect.succeed(undefined))),
              Effect.flatMap((row) =>
                row === undefined ? Effect.succeed(undefined) : Effect.map(decodeResult(row), (got) => got.session),
              ),
              Effect.orElseSucceed(() => undefined),
            )

          return yield* answer(Machine.Name.make(at.machine), endpoint, response, get)
        })

      return (effect) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest
          const at = target(request.method, request.url, request.headers[MACHINE_HEADER])

          if (at === undefined || at.machine === self.name || at.machine === self.id) return yield* effect
          const endpoint = Requests.endpointOf(request.method, request.url)

          if (endpoint === undefined) return yield* effect

          if (at.others.length > 0)
            return yield* refused(
              new Forbidden({
                method: endpoint.identifier,
                message: `${endpoint.identifier} names several machines (${[at.machine, ...at.others].join(", ")})`,
              }),
            )

          return yield* forward(request, endpoint, at).pipe(Effect.catchIf(Schema.is(Refusal), refused))
        })
    }),
    { global: true },
  )

export const layer = make((sessionStore, remoteStore, request, method) =>
  resolveCaller(sessionStore, remoteStore, request.headers, method),
)

export const tcpLayer = make((_sessionStore, _remoteStore, request) =>
  Effect.succeed(Data.taggedEnum<CallerIdentity>().Tcp(userProject(reader(request.headers)))),
)
