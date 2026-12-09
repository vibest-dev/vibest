import { PIPE_BASE } from "@vibest/client/pipe"
import { App } from "@vibest/core/app"
import { Identity } from "@vibest/core/identity"
import { IssueStore } from "@vibest/core/issue/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { SessionStore } from "@vibest/core/session/store"
import { REMOTE_CALLS } from "@vibest/protocol/access"
import { Forbidden, InvalidCaller, ProtocolRejected } from "@vibest/protocol/errors"
import type { CallerIdentity } from "@vibest/protocol/middleware"
import {
  CALLER_HEADER,
  callerHarnessHeaders,
  MACHINE_HEADER,
  PROJECT_HEADER,
  REMOTE_BY_USER,
  remoteHeaders,
} from "@vibest/protocol/protocol"
import { SessionInfo } from "@vibest/protocol/schemas"
import { address } from "@vibest/schema/id"
import { MachineIncompatible, MachineUnavailable, MachineNotFound } from "@vibest/schema/machine"
import { HandoffRefused, SessionNotFound } from "@vibest/schema/session"
import { Data, Effect, Option, Predicate, Schema, Stream } from "effect"
import {
  HttpBody,
  HttpClientRequest,
  type HttpClientResponse,
  HttpRouter,
  HttpServerRequest,
  HttpServerResponse,
} from "effect/http"
import * as Headers from "effect/http/Headers"

import { checkProtocol, reader, resolveCaller, userProject } from "../gates.ts"
import { Requests } from "../requests.ts"
import { Address } from "./address.ts"
import type { Link } from "./line.ts"
import { Machines } from "./machines.ts"

export * as Forward from "./forward.ts"

const ADDRESS = /^([^/\s]+)\/(ses_[0-9A-Za-z]{1,26})$/

const STREAMED = /text\/event-stream|ndjson/

const Refusal = Schema.Union([
  Forbidden,
  InvalidCaller,
  ProtocolRejected,
  SessionNotFound,
  MachineNotFound,
  MachineUnavailable,
  MachineIncompatible,
  HandoffRefused,
])

type Refusal = typeof Refusal.Type

const STATUS: Record<Refusal["_tag"], number> = {
  Forbidden: 403,
  InvalidCaller: 403,
  ProtocolRejected: 426,
  SessionNotFound: 404,
  MachineNotFound: 404,
  MachineUnavailable: 503,
  MachineIncompatible: 409,
  HandoffRefused: 422,
}

const refused = (e: Refusal) => HttpServerResponse.schemaJson(Refusal)(e, { status: STATUS[e._tag] }).pipe(Effect.orDie)

const decoded = Option.liftThrowable(decodeURIComponent)

const decodeInfo = Schema.decodeUnknownEffect(SessionInfo)

const addressed = (value: string) => {
  const found = ADDRESS.exec(value)

  return found === null ? undefined : { machine: found[1]!, id: found[2]! }
}

export const target = (url: string, header: string | undefined) => {
  const at = url.indexOf("?")
  const path = at < 0 ? url : url.slice(0, at)
  const query = at < 0 ? "" : url.slice(at + 1)
  const named = new Set(header === undefined || header === "" ? [] : [header])

  const plain = (value: string) => {
    const found = addressed(Option.getOrElse(decoded(value), () => value))

    if (found === undefined) return value
    named.add(found.machine)

    return encodeURIComponent(found.id)
  }

  const segments = path.split("/").map(plain)

  const params =
    query === ""
      ? []
      : query.split("&").map((pair) => {
          const eq = pair.indexOf("=")

          return eq < 0 ? pair : `${pair.slice(0, eq)}=${plain(pair.slice(eq + 1))}`
        })

  const [machine, ...others] = named

  return machine === undefined
    ? undefined
    : { machine, others, url: `${segments.join("/")}${params.length === 0 ? "" : `?${params.join("&")}`}` }
}

const PASSED = (name: string) =>
  !name.startsWith("vibest-") && name !== "host" && name !== "content-length" && name !== "connection"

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
      const issueStore = yield* IssueStore.Service
      const { version } = yield* App.Service

      const viewed = (name: string, row: SessionInfo) =>
        Effect.map(machines.viewSessions(name, [row]), (rows) => rows[0]!)

      const withTerminal = (name: string, text: string, row: SessionInfo | undefined) =>
        Effect.gen(function* () {
          const shown = row === undefined ? undefined : yield* viewed(name, row)

          return JSON.stringify({
            ...JSON.parse(text),
            ...(shown?.terminal !== null && shown?.terminal !== undefined && { terminal: shown.terminal }),
            ...(shown?.view !== undefined && { view: shown.view }),
          })
        })

      const answer = (
        name: string,
        method: string,
        response: HttpClientResponse.HttpClientResponse,
        link: Link,
        get: Effect.Effect<SessionInfo | undefined>,
      ) =>
        Effect.gen(function* () {
          const localize = Address.localizer(sessionStore, name)
          const contentType = Option.getOrUndefined(Headers.get(response.headers, "content-type"))

          if (contentType !== undefined && STREAMED.test(contentType))
            return HttpServerResponse.stream(
              link.stream(response.stream).pipe(
                Stream.decodeText,
                Stream.splitLines,
                Stream.mapEffect((line) => localize(line)),
                Stream.map((line) => `${line}\n`),
                Stream.encodeText,
              ),
              { status: response.status, contentType },
            )

          const text = yield* link.call(response.text)

          const shown =
            response.status !== 200
              ? text
              : method === "session.get"
                ? yield* got(name, text)
                : method === "session.read"
                  ? yield* withTerminal(name, text, yield* get)
                  : text

          return HttpServerResponse.text(yield* localize(shown), {
            status: response.status,
            ...(contentType !== undefined && { contentType }),
          })
        })

      const got = (name: string, text: string) =>
        Effect.gen(function* () {
          const raw = JSON.parse(text)
          const shown = yield* viewed(name, yield* decodeInfo(raw).pipe(Effect.orDie))
          const at = address(name, shown.sessionId)

          return JSON.stringify({ ...raw, ...shown, issues: (yield* issueStore.refsOf([at])).get(at) ?? [] })
        })

      const named = (id: string, raw: Uint8Array) =>
        Effect.gen(function* () {
          const row = yield* sessionStore.getSession(id)
          const sent = JSON.parse(new TextDecoder().decode(raw))

          return new TextEncoder().encode(
            JSON.stringify({
              ...sent,
              by: { session: id, ...(row !== undefined && { agent: row.agent, title: row.title }) },
            }),
          )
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
        endpoint: NonNullable<ReturnType<typeof Requests.endpointOf>>,
        at: { machine: string; url: string },
      ) =>
        Effect.gen(function* () {
          const method = endpoint.identifier
          const read = reader(request.headers)

          if (read(CALLER_HEADER) === "remote")
            return yield* new Forbidden({
              method,
              message: `${method} from another machine is not sent on to ${at.machine}`,
            })

          if (!REMOTE_CALLS.has(method))
            return yield* new Forbidden({
              method,
              message: `${method} runs only on the machine asked; it is not sent to ${at.machine}`,
            })

          const rejected = yield* checkProtocol(sessionStore, read, version)

          if (rejected !== undefined)
            return yield* new ProtocolRejected({ ...rejected.mismatch, method, callerProtocol: rejected.sent })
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
            ...(session === undefined && project !== undefined && { [PROJECT_HEADER]: project }),
            ...remoteHeaders(self.id, project ?? "", session?.sessionId ?? REMOTE_BY_USER),
            ...(Predicate.isTagged(caller, "Cli") &&
              caller.declared !== undefined &&
              callerHarnessHeaders(caller.declared)),
          }

          const outgoing = HttpClientRequest.make(endpoint.method)(`${PIPE_BASE}${at.url}`).pipe(
            HttpClientRequest.setHeaders(headers),
            body === undefined || body.byteLength === 0
              ? (r) => r
              : HttpClientRequest.setBody(HttpBody.uint8Array(new Uint8Array(body), request.headers["content-type"])),
          )

          const response = yield* link.call(link.http.execute(outgoing))

          const get = link
            .call(
              link.http.execute(
                HttpClientRequest.get(`${PIPE_BASE}/api/session/${id}`).pipe(HttpClientRequest.setHeaders(headers)),
              ),
            )
            .pipe(
              Effect.flatMap((row) => (row.status === 200 ? link.call(row.json) : Effect.succeed(undefined))),
              Effect.flatMap((row) => (row === undefined ? Effect.succeed(undefined) : decodeInfo(row))),
              Effect.orElseSucceed(() => undefined),
            )

          return yield* answer(at.machine, method, response, link, get)
        })

      return (effect) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest
          const at = target(request.url, request.headers[MACHINE_HEADER])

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
