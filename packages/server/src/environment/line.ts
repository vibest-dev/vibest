import { withHeaders } from "@vibest/client/client"
import { PIPE_BASE, pipeHttpClient } from "@vibest/client/pipe"
import { App } from "@vibest/core/app"
import { PlatformNode } from "@vibest/core/effect/platform"
import { EXIT_WAIT, Link, EnvironmentDown, EnvironmentRejected, unrejected } from "@vibest/core/environment/link"
import { Identity } from "@vibest/core/identity"
import { VibestApi } from "@vibest/protocol/api"
import type { ServerStopping, InvalidCaller, InvalidRequest, ProtocolRejected } from "@vibest/protocol/errors"
import { EventReaderGroup, knownEvents } from "@vibest/protocol/groups/event"
import { DefectMiddleware, RemoteCallsMiddleware, SchemaErrorMiddleware } from "@vibest/protocol/middleware"
import { GENERATION, peerHeaders } from "@vibest/protocol/protocol"
import {
  connectedAction,
  type Environment,
  Name as EnvironmentName,
  EnvironmentIncompatible,
  type EnvironmentStatus,
  EnvironmentUnavailable,
  EnvironmentUpgradeFailed,
  inFlightAction,
  upgradeAction,
} from "@vibest/schema/environment"
import { Layout } from "@vibest/schema/layout"
import { compareVersions } from "@vibest/schema/semver"
import type { Server } from "@vibest/schema/server"
import { LayerNode } from "@vibest/util/layer-node"
import { Effect, Layer, Match, Option, Predicate, type Schema, Stream } from "effect"
import type * as Sse from "effect/encoding/Sse"
import type { HttpClientError } from "effect/http"
import { HttpApi, HttpApiClient } from "effect/http-api"

import { Iroh } from "./iroh.ts"
import { Ssh } from "./ssh.ts"

export * as Line from "./line.ts"

const EventReaderApi = HttpApi.make("server")
  .add(EventReaderGroup.middleware(RemoteCallsMiddleware).middleware(DefectMiddleware))
  .middleware(SchemaErrorMiddleware)

const LINE_CALLS = ["remote.hello", "remote.outbox", "remote.ack"]

const advice = (upgrade: string, theirs: string, here: string) => {
  const order = compareVersions(theirs, here)

  return order < 0
    ? upgrade
    : order > 0
      ? "update this environment (vibest upgrade)"
      : "install one release on both environments"
}

export type LineError =
  | HttpClientError.HttpClientError
  | Schema.SchemaError
  | Sse.Retry
  | Sse.SseError
  | InvalidRequest
  | ProtocolRejected
  | ServerStopping
  | InvalidCaller
  | EnvironmentDown

const LINE_TAGS: Record<LineError["_tag"], true> = {
  HttpClientError: true,
  SchemaError: true,
  Retry: true,
  SseError: true,
  InvalidRequest: true,
  ProtocolRejected: true,
  ServerStopping: true,
  InvalidCaller: true,
  EnvironmentDown: true,
}

export const isLineError = (e: unknown): e is LineError =>
  Predicate.hasProperty(e, "_tag") && Predicate.isString(e._tag) && Object.hasOwn(LINE_TAGS, e._tag)

const make = Effect.gen(function* () {
  const spawn = yield* Ssh.Spawn
  const iroh = yield* Iroh.Service
  const self = yield* Identity.Service
  const { version: here } = yield* App.Service
  const layout = yield* Layout

  const reach = (name: Environment.Name, address: Environment.Address, savedAs?: string) =>
    Effect.gen(function* () {
      const dialed = yield* address.type === "ssh"
        ? Ssh.dial(spawn, layout.home, name, address.destination, savedAs)
        : Iroh.dial(iroh, name, address)

      const down = (cause: unknown) =>
        dialed.ended.pipe(
          Effect.timeoutOption(EXIT_WAIT),
          Effect.map(
            Option.getOrElse(
              () =>
                new EnvironmentDown({
                  message:
                    cause instanceof Error && cause.message !== "" ? cause.message : `the connection to ${name} failed`,
                }),
            ),
          ),
        )

      const gone = Effect.flatMap(dialed.ended, (reason) => Effect.fail(reason))

      const opening = <A, E extends { readonly message: string }>(call: Effect.Effect<A, E>) =>
        Effect.raceFirst(call, gone).pipe(
          Effect.mapError((e) => (e instanceof EnvironmentDown ? e : new EnvironmentDown({ message: e.message }))),
        )

      const http = yield* Effect.raceFirst(pipeHttpClient(dialed.socket), gone).pipe(
        Effect.catch((e) => {
          if (Predicate.isTagged(e, "EnvironmentDown")) return Effect.fail(e)

          if (Predicate.isTagged(e, "PipeIncompatible") && !e.message.startsWith("pipe closed"))
            return Effect.fail(
              new EnvironmentDown({
                message: `${name} ${e.message}; ${dialed.garbled}`,
              }),
            )

          return Effect.flatMap(down(e), (reason) => Effect.fail(reason))
        }),
      )

      const client = yield* HttpApiClient.makeWith(VibestApi, { httpClient: http, baseUrl: PIPE_BASE })

      const ping = yield* opening(
        client["server.server"]
          ["server.ping"]()
          .pipe(
            Effect.catchTag("HttpClientError", (e) =>
              e.response?.status === 404 ? Effect.succeed(null) : Effect.fail(e),
            ),
          ),
      )

      if (ping === null)
        return yield* new EnvironmentDown({
          message: `${name} runs a vibest too old to answer server.ping; ${dialed.upgrade(savedAs)}`,
          stop: "mismatch",
        })

      return { dialed, down, gone, opening, http, client, ping }
    })

  const version = (name: Environment.Name, address: Environment.Address) =>
    Effect.map(reach(name, address), ({ ping }) => ping.version).pipe(Effect.scoped)

  const upgrade = (name: Environment.Name, address: Environment.Address, input: Server.UpgradeInput) =>
    Effect.gen(function* () {
      const { client, gone } = yield* reach(name, address)
      const failed = (message: string) => Effect.fail(new EnvironmentUpgradeFailed({ message: `${name}: ${message}` }))

      yield* withHeaders(client["server.server"]["server.upgrade"]({ payload: input }), peerHeaders(self.id)).pipe(
        Effect.raceFirst(gone),
        Effect.catch((e) =>
          Predicate.isTagged(e, "EnvironmentDown") ||
          (Predicate.isTagged(e, "HttpClientError") && e.response === undefined)
            ? Effect.void
            : failed(e.message),
        ),
      )
    }).pipe(Effect.scoped)

  const open = (
    name: Environment.Name,
    route: Link.Route,
    savedAs?: string,
    labelFor?: (id: Environment.Id) => string,
  ) =>
    Effect.gen(function* () {
      const address = route.type === "invite" ? yield* Iroh.redeem(iroh, name, route.invite, self) : route
      const { dialed, down, gone, opening, http, client, ping } = yield* reach(name, address, savedAs)
      const reader = yield* HttpApiClient.makeWith(EventReaderApi, { httpClient: http, baseUrl: PIPE_BASE })

      if (ping.generation !== GENERATION)
        return yield* new EnvironmentDown({
          message: `${name} runs vibest ${ping.version} (generation ${ping.generation ?? "none"}, this environment ${GENERATION}); ${advice(dialed.upgrade(savedAs), ping.version, here)}`,
          stop: "mismatch",
        })

      const offered = new Set(ping.remote)
      const lacking = LINE_CALLS.find((op) => !offered.has(op))

      if (lacking !== undefined)
        return yield* new EnvironmentDown({
          message: `${name} runs vibest ${ping.version}, which has no ${lacking}; ${advice(dialed.upgrade(savedAs), ping.version, here)}`,
          stop: "mismatch",
        })

      const greet = (callsMe: Environment.Name) =>
        withHeaders(
          client["server.remote"]["remote.hello"]({
            payload: { environmentId: self.id, name: self.name, callsMe },
          }),
          peerHeaders(self.id),
        )

      const firstLabel = savedAs !== undefined && savedAs.trim() !== "" ? EnvironmentName.make(savedAs) : name

      const hello = yield* opening(greet(firstLabel))

      const { environmentId } = hello

      const resolved = labelFor !== undefined ? labelFor(environmentId) : savedAs

      const who = resolved && resolved.trim() !== "" ? resolved : name.trim() !== "" ? name : environmentId

      const finalLabel = EnvironmentName.make(who)

      if (environmentId !== self.id && finalLabel !== firstLabel) yield* opening(greet(finalLabel))

      const unavailable = (message: string, status: EnvironmentStatus = "connecting", action = inFlightAction(who)) =>
        Effect.fail(new EnvironmentUnavailable({ environmentId, status, message, action }))

      const rejected = (message: string) =>
        Effect.fail(
          new EnvironmentRejected({
            environmentId,
            message: `${name} rejected it: ${message}; when ${name} runs another vibest release, updating one side (vibest upgrade) may help`,
            defect: false,
          }),
        )

      const kept = (message: string) => Effect.fail(new EnvironmentRejected({ environmentId, message, defect: true }))

      const unread = (message: string) =>
        kept(`${name} answered and this vibestd could not read the answer (${message}); it may have arrived`)

      const answered = (e: HttpClientError.HttpClientError, status: number) =>
        status >= 500
          ? kept(`${name} failed on it (${e.message}); its vibestd log says why`)
          : status >= 400
            ? rejected(e.message)
            : unread(e.message)

      const recover =
        (lost: (reason: string) => string) =>
        (e: LineError): Effect.Effect<never, EnvironmentUnavailable | EnvironmentIncompatible | EnvironmentRejected> =>
          Match.value(e).pipe(
            Match.tagsExhaustive({
              HttpClientError: (e) =>
                e.response === undefined
                  ? Effect.flatMap(down(e), (reason) => unavailable(lost(reason.message)))
                  : answered(e, e.response.status),
              SchemaError: (e) => unread(e.message),
              Retry: (e) => Effect.flatMap(down(e), (reason) => unavailable(lost(reason.message))),
              SseError: (e) => Effect.flatMap(down(e), (reason) => unavailable(lost(reason.message))),
              InvalidRequest: (e) => rejected(e.message),
              EnvironmentDown: (e) => unavailable(lost(e.message)),
              ProtocolRejected: (e) =>
                Effect.fail(
                  new EnvironmentIncompatible({
                    environmentId,
                    targetType: address.type,
                    message: `${name}: ${e.message}`,
                    action: upgradeAction(who),
                  }),
                ),
              ServerStopping: (e) => unavailable(`${name}: ${e.message}`, "connecting", connectedAction(who)),
              InvalidCaller: (e) => unavailable(`${name}: ${e.message}`, "connected", inFlightAction(who)),
            }),
          )

      const line =
        (lost: (reason: string) => string) =>
        <A, E>(effect: Effect.Effect<A, E | LineError>) =>
          Effect.catchIf(Effect.raceFirst(effect, gone), isLineError, recover(lost))

      const stream = <A, E>(s: Stream.Stream<A, E | LineError>) =>
        s.pipe(
          Stream.interruptWhen(gone),
          Stream.catchIf(isLineError, (e) =>
            Stream.fromEffect(
              recover(
                (reason) =>
                  `lost the line to ${name} during the call (${reason}); it may have happened there; check, then retry`,
              )(e).pipe(Effect.mapError((err) => unrejected(err, who))),
            ),
          ),
        )

      const call = line(
        (reason) =>
          `lost the line to ${name} during the call (${reason}); it may have happened there; check, then retry`,
      )

      const peer = (caller: Link.Caller = {}) => peerHeaders(self.id, caller)

      const link: Link.Link = {
        name,
        environmentId,
        offered,
        version: ping.version,
        advice: (savedAs) => advice(dialed.upgrade(savedAs), ping.version, here),
        targetType: address.type,
        exited: dialed.ended,
        run: (input, caller) =>
          call(withHeaders(client["server.remote"]["remote.run"]({ payload: input }), peer(caller))),
        link: (edges) => call(withHeaders(client["server.remote"]["remote.link"]({ payload: { edges } }), peer())),
        unlink: (edges) => call(withHeaders(client["server.remote"]["remote.unlink"]({ payload: { edges } }), peer())),
        sessions: (query, caller) =>
          call(
            withHeaders(
              client["server.session"]["session.list"]({
                headers: {},
                query: {
                  ...(query.stopped !== undefined && { stopped: query.stopped }),
                  ...(query.archived !== undefined && { archived: query.archived }),
                  limit: query.limit,
                  ...(query.cursor !== undefined && { cursor: query.cursor }),
                },
              }),
              peer(caller),
            ),
          ),
        send: (sessionId, input, caller) =>
          call(
            withHeaders(
              client["server.session"]["session.send"]({ params: { sessionId }, payload: input, headers: {} }),
              peer(caller),
            ),
          ),
        report: call(greet(finalLabel)),
        outbox: Stream.unwrap(withHeaders(client["server.remote"]["remote.outbox"](), peer())).pipe(
          Stream.interruptWhen(gone),
          Stream.catch(() => Stream.empty),
        ),
        ack: (itemIds) => call(withHeaders(client["server.remote"]["remote.ack"]({ payload: { itemIds } }), peer())),
        events: (types) =>
          stream(
            knownEvents(
              Stream.unwrap(
                withHeaders(
                  reader["server.event"]["event.subscribe"]({ query: types === undefined ? {} : { types } }),
                  peer(),
                ),
              ),
            ),
          ),
        forward: (request) =>
          Effect.map(call(http.execute(request)), (response) => ({
            status: response.status,
            headers: response.headers,
            arrayBuffer: call(response.arrayBuffer),
            json: call(response.json),
            stream: stream(response.stream),
          })),
      }

      return { address, hello, version: ping.version, link } satisfies Link.Opened
    })

  return Link.Service.of({ open, version, upgrade })
})

export const layer = Layer.effect(Link.Service, make)

export const node = LayerNode.make({
  service: Link.Service,
  layer,
  deps: [Ssh.spawnNode, Iroh.node, Identity.node, App.node, PlatformNode.layout],
})
