import { App } from "@vibest/core/app"
import { Identity } from "@vibest/core/identity"
import type { RemoteScope } from "@vibest/core/remote/sql"
import { RemoteStore } from "@vibest/core/remote/store"
import { Runtimes, runtimesHere } from "@vibest/core/runtime/registry"
import { VibestApi } from "@vibest/protocol/api"
import { Forbidden } from "@vibest/protocol/errors"
import { Caller, type CallerIdentity } from "@vibest/protocol/middleware"
import { PROJECT_HEADER } from "@vibest/schema/headers"
import { Context, Effect, Layer, Predicate } from "effect"
import { HttpApiBuilder } from "effect/http-api"

import { Inbound } from "../machine/inbound.ts"
import { Kind } from "../machine/kind.ts"
import { ListScope } from "../machine/remote.ts"
import * as CallerChecks from "./caller.ts"

const notRemote = (method: string) => new Forbidden({ method, message: `${method} is for another vibestd` })

const remoteOf = (method: string) =>
  Effect.flatMap(Caller, (c) =>
    Predicate.isTagged(c, "Remote") ? Effect.succeed(c.remoteId) : Effect.fail(notRemote(method)),
  )

const scopeOf = (
  method: string,
  c: Extract<CallerIdentity, { readonly _tag: "Remote" }>,
): Effect.Effect<RemoteScope, Forbidden> => {
  if (c.projectId === undefined && c.sessionId !== undefined)
    return Effect.fail(new Forbidden({ method, message: `${method} needs the calling project (${PROJECT_HEADER})` }))

  return Effect.succeed({
    remote: c.remoteId,
    project: c.projectId ?? "",
    ...(c.sessionId !== undefined && { session: c.sessionId }),
  })
}

const remoteScope = (method: string) =>
  Effect.flatMap(Caller, (c) => (Predicate.isTagged(c, "Remote") ? scopeOf(method, c) : Effect.succeed(undefined)))

type Reached =
  | { readonly c: undefined; readonly scope: RemoteScope }
  | { readonly c: Exclude<CallerIdentity, { readonly _tag: "Remote" }>; readonly scope: undefined }

const reach = (method: CallerChecks.MethodOf<"agent" | "owner">): Effect.Effect<Reached, Forbidden, Caller> =>
  Effect.gen(function* () {
    const c = yield* Caller

    if (Predicate.isTagged(c, "Remote")) return { c: undefined, scope: yield* scopeOf(method, c) }

    return { c, scope: undefined }
  })

const listScope = (all: boolean | undefined) =>
  Effect.gen(function* () {
    const { c, scope } = yield* reach("session.list")

    if (c === undefined)
      return scope.project === "" && scope.session === undefined ? ListScope.All() : ListScope.Remote(scope)

    if (Predicate.isTagged(c, "Session")) return ListScope.Project({ id: c.projectId })

    return all === true || c.projectId === undefined ? ListScope.All() : ListScope.Project({ id: c.projectId })
  })

const routing = { reach, listScope }

export type RoutingInterface = typeof routing

export class Routing extends Context.Service<Routing, RoutingInterface>()("vibest/Routing") {}

export const routingLayer = Layer.succeed(Routing, routing)

export const RemoteHandler = HttpApiBuilder.group(VibestApi, "server.remote", (handlers) =>
  Effect.gen(function* () {
    const remoteStore = yield* RemoteStore.Service
    const self = yield* Identity.Service
    const { version } = yield* App.Service
    const { kind } = yield* Kind.HostKind
    const inbound = yield* Inbound.Service
    const runtimes = yield* Runtimes.Service

    return handlers
      .handle("remote.hello", ({ payload: { machineId: id, name, callsMe } }) =>
        Effect.gen(function* () {
          if ((yield* remoteOf("remote.hello")) !== id)
            return yield* new Forbidden({
              method: "remote.hello",
              message: "remote.hello names the vibestd that calls it",
            })

          if (id !== self.id) yield* remoteStore.noteRemote({ id, name, callsMe })

          return { machineId: self.id, name: self.name, version, kind, runtimes: yield* runtimesHere(runtimes) }
        }),
      )
      .handle("remote.run", ({ payload }) =>
        Effect.gen(function* () {
          const scope = yield* remoteScope("remote.run")

          if (scope === undefined) return yield* notRemote("remote.run")

          const ran = yield* inbound.run(scope.remote, scope.project, scope.session, payload)

          return {
            sessionId: ran.sessionId,
            harness: ran.harness,
            ...(ran.provider !== undefined && { provider: ran.provider }),
            ...(ran.model !== undefined && { model: ran.model }),
            routing: { decisions: ran.decisions, trace: ran.trace },
          }
        }),
      )
      .handle("remote.outbox", () => Effect.map(remoteOf("remote.outbox"), (id) => inbound.outbox(id)))
      .handle("remote.ack", ({ payload: { itemIds } }) =>
        Effect.flatMap(remoteOf("remote.ack"), (id) => inbound.ack(id, itemIds)),
      )
      .handle("remote.link", ({ payload: { edges } }) =>
        remoteOf("remote.link").pipe(Effect.andThen(inbound.link(edges))),
      )
      .handle("remote.unlink", ({ payload: { edges } }) =>
        remoteOf("remote.unlink").pipe(Effect.andThen(inbound.unlink(edges))),
      )
  }),
)
