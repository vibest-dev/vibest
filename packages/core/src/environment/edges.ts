import { type Environment, EnvironmentIncompatible, EnvironmentUnavailable } from "@vibest/schema/environment"
import type { Actor } from "@vibest/schema/event"
import { type EdgeSpec, type Session, SessionNotFound } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer } from "effect"

import { LinkRefused, resolveLiveTarget } from "../dispatch/dispatch.ts"
import { Identity } from "../identity.ts"
import { dedupePairs, expandEdgeSpec } from "../session/sql-edges.ts"
import { SessionStore } from "../session/store.ts"
import { Remote } from "./remote.ts"

export * as Edges from "./edges.ts"

const keyOf = (ref: Session.Ref) => `${ref.environmentId}\0${ref.sessionId}`

const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const remote = yield* Remote.Service
  const self = yield* Identity.Service

  const resolve = Effect.fn("Edges.resolve")(function* (projectId: string, ref: Session.Ref) {
    if (ref.environmentId === self.id) {
      yield* resolveLiveTarget(sessionStore, projectId)(ref.sessionId)

      return ref
    }

    const rows = yield* remote.liveSessions(ref.environmentId, projectId)

    if (!rows.some((row) => row.sessionId === ref.sessionId))
      return yield* new SessionNotFound({
        sessionId: ref.sessionId,
        message: `no session ${ref.sessionId} in ${ref.environmentId}`,
      })

    return ref
  })

  const apply = Effect.fn("Edges.apply")(function* (
    pairs: ReadonlyArray<readonly [Session.Ref, Session.Ref]>,
    mode: "link" | "unlink",
    actor: Actor,
  ) {
    const localEdges: Array<Session.Edge> = []
    const remoteEdges = new Map<Environment.Id, Array<Session.Edge>>()
    const edges = pairs.map(([from, to]) => ({ from, to }))

    for (const edge of edges) {
      const { from, to } = edge

      for (const owner of new Set([from.environmentId, to.environmentId])) {
        if (owner === self.id) localEdges.push(edge)
        else {
          const batch = remoteEdges.get(owner)

          if (batch === undefined) remoteEdges.set(owner, [edge])
          else batch.push(edge)
        }
      }
    }

    const applied: Array<string> = []

    if (localEdges.length > 0) {
      yield* mode === "link"
        ? sessionStore.linkSessions(localEdges, actor)
        : sessionStore.unlinkSessions(localEdges, actor)
      applied.push("here")
    }

    for (const [environmentId, batch] of remoteEdges) {
      const partly = (message: string) =>
        applied.length === 0
          ? message
          : `${message}; the ${mode} applied ${applied.join(", ")} but not on ${environmentId}: run it again once ${environmentId} is back, and it completes`

      yield* (mode === "link" ? remote.link(environmentId, batch) : remote.unlink(environmentId, batch)).pipe(
        Effect.catchTags({
          EnvironmentUnavailable: (e) =>
            Effect.fail(
              new EnvironmentUnavailable({
                ...(e.environmentId !== undefined && { environmentId: e.environmentId }),
                status: e.status,
                ...(e.targetType !== undefined && { targetType: e.targetType }),
                message: partly(e.message),
                action: e.action,
              }),
            ),
          EnvironmentIncompatible: (e) =>
            Effect.fail(
              new EnvironmentIncompatible({
                ...(e.environmentId !== undefined && { environmentId: e.environmentId }),
                ...(e.targetType !== undefined && { targetType: e.targetType }),
                message: partly(e.message),
                action: e.action,
              }),
            ),
        }),
      )
      applied.push(`on ${environmentId}`)
    }

    return { edges }
  })

  return {
    resolve,

    change: Effect.fn("Edges.change")((projectId: string, spec: EdgeSpec, mode: "link" | "unlink", actor: Actor) =>
      expandEdgeSpec(
        spec,
        (ref) => resolve(projectId, ref),
        keyOf,
        (message) => Effect.fail(new LinkRefused({ message })),
      ).pipe(Effect.flatMap((pairs) => apply(pairs, mode, actor))),
    ),

    linkRun: Effect.fn("Edges.linkRun")(
      (
        run: Session.Ref,
        ends: {
          readonly from: ReadonlyArray<Session.Ref>
          readonly to: ReadonlyArray<Session.Ref>
          readonly with: ReadonlyArray<Session.Ref>
        },
        actor: Actor,
      ) => {
        const pairs = dedupePairs(
          [
            ...ends.from.map((from): readonly [Session.Ref, Session.Ref] => [from, run]),
            ...ends.to.map((to): readonly [Session.Ref, Session.Ref] => [run, to]),
            ...ends.with.flatMap((target): ReadonlyArray<readonly [Session.Ref, Session.Ref]> => [
              [target, run],
              [run, target],
            ]),
          ],
          keyOf,
        )

        return pairs.length > 0 ? Effect.asVoid(apply(pairs, "link", actor)) : Effect.void
      },
    ),
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("@vibest/Edges") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, Remote.node, Identity.node],
})
