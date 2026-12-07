import { App } from "@vibest/core/app"
import { Identity } from "@vibest/core/identity"
import type { RemoteScope } from "@vibest/core/remote/sql"
import { RemoteStore } from "@vibest/core/remote/store"
import { Runtimes, runtimesHere } from "@vibest/core/runtime/registry"
import { SessionStore } from "@vibest/core/session/store"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller, type CallerIdentity } from "@vibest/protocol/middleware"
import type { SendBody, RunPayload } from "@vibest/protocol/payloads"
import { REMOTE_BY_USER, REMOTE_PROJECT_HEADER } from "@vibest/protocol/protocol"
import type { AgentFrom } from "@vibest/schema/event"
import { randomId } from "@vibest/schema/id"
import { Context, Effect, Layer, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Inbound } from "../machine/inbound.ts"
import { Kind } from "../machine/kind.ts"
import { type At, type Links, ListScope, Remote } from "../machine/remote.ts"
import * as CallerChecks from "./caller.ts"

type Routed =
  | "session.send"
  | "session.interrupt"
  | "session.stop"
  | "session.handoff"
  | "session.archive"
  | "session.get"
  | "session.peek"

type Local<A, E, R> = (id: string) => Effect.Effect<A, E, R>

const notRemote = (method: string) => new Forbidden({ method, message: `${method} is for another vibestd` })

const byOf = (c: CallerIdentity) => (Predicate.isTagged(c, "Session") ? c.sessionId : REMOTE_BY_USER)

const remoteOf = (method: string) =>
  Effect.flatMap(Caller, (c) =>
    Predicate.isTagged(c, "Remote") ? Effect.succeed(c.remoteId) : Effect.fail(notRemote(method)),
  )

const remoteScope = (method: string) =>
  Effect.flatMap(Caller, (c): Effect.Effect<RemoteScope | undefined, Forbidden> => {
    if (!Predicate.isTagged(c, "Remote")) return Effect.succeed(undefined)

    if (c.projectId === undefined)
      return Effect.fail(
        new Forbidden({ method, message: `${method} needs the calling project (${REMOTE_PROJECT_HEADER})` }),
      )

    return Effect.succeed({
      remote: c.remoteId,
      project: c.projectId,
      ...(c.session !== undefined && { session: c.session }),
    })
  })

const makeRouting = Effect.gen(function* () {
  const deps = yield* CallerChecks.Service
  const remote = yield* Remote.Service
  const sessionStore = yield* SessionStore.Service
  const remoteStore = yield* RemoteStore.Service
  const senderHere = (by: string) => (by === REMOTE_BY_USER ? Effect.succeed(undefined) : remoteStore.senderOf(by))

  const reach = (method: Routed | "session.list") =>
    Effect.gen(function* () {
      const scope = yield* remoteScope(method)

      if (scope !== undefined) return { c: undefined, scope }

      return { c: yield* deps.agent(method), scope }
    })

  const away = (id: string) =>
    sessionStore.resolveSession(id).pipe(
      Effect.flatMap((resolved) => sessionStore.getSession(resolved)),
      Effect.map((row) =>
        row === undefined || row.choice.machine === ""
          ? undefined
          : { at: { machine: row.choice.machine, id: row.id }, project: row.projectId },
      ),
      Effect.orElseSucceed(() => undefined),
    )

  const routed = <A, E, R2, B, F>(
    method: Routed,
    id: string,
    local: Local<A, E, R2>,
    forwarded: (at: At, project: string, by: string) => Effect.Effect<B, F>,
  ) =>
    Effect.gen(function* () {
      const caller = yield* Caller
      const there = Predicate.isTagged(caller, "Remote") ? undefined : yield* away(id)

      if (there === undefined) return yield* local(id)
      const c = yield* deps.agent(method)

      return yield* forwarded(there.at, there.project, byOf(c))
    })

  const hold = <E>(at: At, content: string, request: string, from: AgentFrom | undefined, away: E) =>
    Effect.gen(function* () {
      const machine = yield* remoteStore.machineNamed(at.machine)

      if (machine === undefined) return yield* Effect.fail(away)
      yield* remoteStore.holdSend({ remoteId: machine.remoteId, recipient: at.id, content, request, from })

      return { id: at.id, machine: at.machine }
    })

  const forwardSend = (
    p: SendBody & { readonly id: string },
    targetAt: At,
    project: string,
    forwardBy: string,
    senderBy: string,
  ) =>
    Effect.gen(function* () {
      if (p.steer === true)
        return yield* new Forbidden({
          method: "session.send",
          message: `${p.id} is on another machine; vibest send --steer reaches only sessions on this machine`,
        })
      const from = yield* senderHere(senderBy)
      const request = p.request ?? randomId()

      return yield* remote
        .forward(targetAt, project, forwardBy, (c, { id }) =>
          c["server.session"]["session.send"]({
            params: { id },
            payload: { message: p.message, request, ...(from !== undefined && { from }) },
          }),
        )
        .pipe(
          Effect.catchTags({
            MachineUnavailable: (e) => hold(targetAt, p.message, request, from, e),
            MachineIncompatible: (e) => hold(targetAt, p.message, request, from, e),
          }),
        )
    })

  const linkedFrom = (caller: string, at: At) =>
    Effect.gen(function* () {
      const machineRow = yield* remoteStore.machineNamed(at.machine)

      const linked =
        machineRow !== undefined &&
        (yield* sessionStore.resolveRemoteEdges(caller, at.id, machineRow.remoteId)).length > 0

      if (!linked)
        return yield* new Forbidden({
          method: "session.send",
          message: `${at.id} on ${at.machine} is not linked from this session; link them with vibest session link`,
        })
    })

  const listScope = (all: boolean | undefined) =>
    Effect.gen(function* () {
      const { c, scope } = yield* reach("session.list")

      if (c === undefined) return ListScope.Remote(scope)

      if (Predicate.isTagged(c, "Session")) return ListScope.Project({ id: c.projectId })

      if (Predicate.isTagged(c, "Ui") || all === true) return ListScope.All()

      return yield* deps.findAt(c.repositoryRoot).pipe(
        Effect.map((row): ListScope => (row === undefined ? ListScope.Nothing() : ListScope.Project({ id: row.id }))),
        Effect.catchTag("NotInRepository", () => Effect.succeed(ListScope.All())),
      )
    })

  return {
    reach,
    listScope,
    routed: {
      send: <A, E, R2>(p: SendBody & { readonly id: string }, local: Local<A, E, R2>) =>
        Effect.gen(function* () {
          const caller = yield* Caller

          if (Predicate.isTagged(caller, "Remote")) return yield* local(p.id)
          const there = yield* away(p.id)

          if (there !== undefined) {
            if (Predicate.isTagged(caller, "Session")) yield* linkedFrom(caller.sessionId, there.at)

            return yield* forwardSend(
              p,
              there.at,
              there.project,
              REMOTE_BY_USER,
              Predicate.isTagged(caller, "Session") ? caller.sessionId : REMOTE_BY_USER,
            )
          }

          if (!Predicate.isTagged(caller, "Session")) return yield* local(p.id)
          const remoteMatches = yield* sessionStore.resolveRemoteEdges(caller.sessionId, p.id)

          if (remoteMatches.length === 0) return yield* local(p.id)

          const localLookup = yield* Effect.result(sessionStore.resolveSession(p.id))

          const match = yield* CallerChecks.oneRemoteMatch(
            p.id,
            CallerChecks.localMatches(localLookup),
            remoteMatches,
            (m) => m.session,
          )

          const machineRow = yield* remoteStore.machineWithRemote(match.remote)

          if (machineRow === undefined) return yield* local(p.id)

          return yield* forwardSend(
            p,
            { machine: machineRow.name, id: match.session },
            caller.projectId,
            REMOTE_BY_USER,
            caller.sessionId,
          )
        }),
      interrupt: <A, E, R2>(id: string, local: Local<A, E, R2>) =>
        routed("session.interrupt", id, local, (at, project, by) =>
          remote.forward(at, project, by, (c, { id }) => c["server.session"]["session.interrupt"]({ params: { id } })),
        ),
      stop: <A, E, R2>(id: string, local: Local<A, E, R2>) =>
        routed("session.stop", id, local, (at, project, by) =>
          remote.forward(at, project, by, (c, { id }) => c["server.session"]["session.stop"]({ params: { id } })),
        ),
      get: <A, E, R2>(id: string, local: Local<A, E, R2>) =>
        routed("session.get", id, local, (at, project, by) => remote.get(at, project, by)),
      peek: <A, E, R2>(id: string, lines: number | undefined, local: Local<A, E, R2>) =>
        routed("session.peek", id, local, (at, project, by) =>
          remote.peek(at, project, by, { ...(lines !== undefined && { lines }) }),
        ),
    },

    runOn: (machine: string, input: RunPayload, session: string, project: string, root: string, links: Links) =>
      remote.run(machine, input, { project, root, session }, links),
  }
})

export type RoutingInterface = Effect.Success<typeof makeRouting>

export class Routing extends Context.Service<Routing, RoutingInterface>()("vibest/Routing") {}

export const routingLayer = Layer.effect(Routing, makeRouting)

export const RemoteHandler = HttpApiBuilder.group(VibestApi, "server.remote", (handlers) =>
  Effect.gen(function* () {
    const remoteStore = yield* RemoteStore.Service
    const self = yield* Identity.Service
    const { version } = yield* App.Service
    const { kind } = yield* Kind.HostKind
    const inbound = yield* Inbound.Service
    const runtimes = yield* Runtimes.Service

    return handlers
      .handle("remote.hello", ({ payload: { id, name } }) =>
        Effect.gen(function* () {
          if ((yield* remoteOf("remote.hello")) !== id)
            return yield* new Forbidden({
              method: "remote.hello",
              message: "remote.hello names the vibestd that calls it",
            })

          if (id !== self.id) yield* remoteStore.noteRemote({ id, name })

          return { id: self.id, name: self.name, version, kind, runtimes: yield* runtimesHere(runtimes) }
        }),
      )
      .handle("remote.sessionSync", ({ payload: input }) =>
        Effect.gen(function* () {
          const scope = yield* remoteScope("remote.sessionSync")

          if (scope === undefined) return yield* notRemote("remote.sessionSync")

          return yield* inbound.sync(scope.remote, scope.project, scope.session, input)
        }),
      )
      .handle("remote.sessionReconcile", ({ payload: { sessions } }) =>
        Effect.flatMap(remoteOf("remote.sessionReconcile"), (id) => inbound.reconcile(id, sessions)),
      )
      .handle("remote.outbox", () => Effect.map(remoteOf("remote.outbox"), (id) => inbound.outbox(id)))
      .handle("remote.ack", ({ payload: { ids } }) =>
        Effect.flatMap(remoteOf("remote.ack"), (id) => inbound.ack(id, ids)),
      )
      .handle("remote.link", ({ payload: { edges } }) =>
        remoteOf("remote.link").pipe(Effect.andThen(inbound.link(edges))),
      )
      .handle("remote.unlink", ({ payload: { edges } }) =>
        remoteOf("remote.unlink").pipe(Effect.andThen(inbound.unlink(edges))),
      )
  }),
)
