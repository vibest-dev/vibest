import type { Actor } from "@vibest/schema/event"
import { parseAddress, SessionPrefix } from "@vibest/schema/id"
import { Machine, MachineNotFound } from "@vibest/schema/machine"
import {
  AmbiguousSession,
  type EdgeSpec,
  Session,
  type Session as SessionSchema,
  SessionNotFound,
} from "@vibest/schema/session"
import type { SessionRef } from "@vibest/schema/terminal"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, Layer, Predicate, Result } from "effect"

import { LinkRefused, resolveLiveTarget } from "../dispatch/dispatch.ts"
import { Identity } from "../identity.ts"
import { RemoteStore } from "../remote/store.ts"
import { dedupePairs, expandEdgeSpec } from "../session/sql-edges.ts"
import { SessionStore } from "../session/store.ts"
import { Remote } from "./remote.ts"

export * as Edges from "./edges.ts"

export type Endpoint =
  | { readonly local: true; readonly id: string; readonly remoteId: string }
  | { readonly local: false; readonly machine: string; readonly id: string; readonly remoteId: string }

const keyOf = (ep: Endpoint) => (ep.local ? ep.id : `${ep.machine}\0${ep.id}`)

const refOf = (ep: Endpoint): SessionRef =>
  ep.local
    ? { sessionId: Session.Id.make(ep.id) }
    : { sessionId: Session.Id.make(ep.id), machine: Machine.Name.make(ep.machine) }

const localMatches = <E>(lookup: Result.Result<string, E | AmbiguousSession>): ReadonlyArray<string> =>
  Predicate.isTagged(lookup, "Success")
    ? [lookup.success]
    : Predicate.isTagged(lookup.failure, "AmbiguousSession")
      ? lookup.failure.matches
      : []

const oneRemoteMatch = (prefix: string, local: ReadonlyArray<string>, remote: ReadonlyArray<Endpoint>) =>
  local.length > 0 || remote.length > 1
    ? Effect.fail(new AmbiguousSession({ prefix, matches: [...local, ...remote.map((m) => m.id)] }))
    : Effect.succeed(remote[0]!)

const make = Effect.gen(function* () {
  const sessionStore = yield* SessionStore.Service
  const remoteStore = yield* RemoteStore.Service
  const remote = yield* Remote.Service
  const self = yield* Identity.Service

  const remoteLiveMatches = (machineName: string, remoteId: string, projectId: string, prefix: string) =>
    remote
      .liveSessions(machineName, projectId)
      .pipe(
        Effect.map((rows) =>
          rows
            .filter((s) => s.sessionId.startsWith(prefix))
            .map((s): Endpoint => ({ local: false, machine: machineName, id: s.sessionId, remoteId })),
        ),
      )

  const resolve = Effect.fn("Edges.resolve")(function* (projectId: string, given: SessionRef) {
    const parsed = parseAddress(given.sessionId)

    const ref =
      given.machine === undefined || given.machine === parsed.machine
        ? parsed
        : { machine: given.machine, id: given.sessionId }

    if (ref.machine === undefined) {
      const resolveLocal = resolveLiveTarget(
        sessionStore,
        projectId,
      )(ref.id).pipe(Effect.map((id): Endpoint => ({ local: true, id, remoteId: self.id })))

      const machineRows = yield* remoteStore.machines

      if (machineRows.length === 0 || !SessionPrefix.test(ref.id)) return yield* resolveLocal

      const hits = (yield* Effect.forEach(
        machineRows,
        (m) =>
          remoteLiveMatches(m.name, m.machineId, projectId, ref.id).pipe(
            Effect.orElseSucceed((): ReadonlyArray<Endpoint> => []),
          ),
        { concurrency: "unbounded" },
      )).flat()

      const localLookup = yield* Effect.result(sessionStore.resolveSession(ref.id))

      const local = localMatches(localLookup)
      const known = new Set(local)
      const remoteHits = hits.filter((hit) => !known.has(hit.id))

      if (remoteHits.length === 0) return yield* resolveLocal

      return yield* oneRemoteMatch(ref.id, local, remoteHits)
    }

    if (!SessionPrefix.test(ref.id))
      return yield* new SessionNotFound({ sessionId: ref.id, message: `no session ${ref.id} on ${ref.machine}` })
    const machineRow = yield* remoteStore.machineNamed(ref.machine)

    if (machineRow === undefined)
      return yield* MachineNotFound.of({
        machine: ref.machine,
        machines: (yield* remoteStore.machines).map((m) => m.name),
      })

    const matches = yield* remoteLiveMatches(ref.machine, machineRow.machineId, projectId, ref.id)

    if (matches.length === 0)
      return yield* new SessionNotFound({ sessionId: ref.id, message: `no session ${ref.id} on ${ref.machine}` })

    if (matches.length > 1)
      return yield* new AmbiguousSession({
        prefix: ref.id,
        matches: matches.map((s) => s.id),
      })

    return matches[0]!
  })

  const apply = Effect.fn("Edges.apply")(function* (
    pairs: ReadonlyArray<readonly [Endpoint, Endpoint]>,
    mode: "link" | "unlink",
    actor: Actor,
  ) {
    const localEdges: Array<{ from: string; to: string; machineId?: string }> = []

    const remoteByMachine = new Map<string, Array<SessionSchema.Edge>>()

    const onMachine = (machine: string, edge: SessionSchema.Edge) =>
      remoteByMachine.set(machine, [...(remoteByMachine.get(machine) ?? []), edge])

    const here = (ep: Endpoint) => ({ sessionId: ep.id })
    const away = (ep: Endpoint) => ({ sessionId: ep.id, machineId: ep.remoteId })

    for (const [from, to] of pairs) {
      const sameMachine = from.local ? to.local : !to.local && to.machine === from.machine

      if (sameMachine) {
        if (from.local) localEdges.push({ from: from.id, to: to.id })
        else onMachine(from.machine, { from: here(from), to: here(to) })
        continue
      }

      if (from.local) localEdges.push({ from: from.id, to: to.id, machineId: to.remoteId })
      else onMachine(from.machine, { from: here(from), to: away(to) })

      if (to.local) localEdges.push({ from: from.id, to: to.id })
      else onMachine(to.machine, { from: away(from), to: here(to) })
    }

    if (localEdges.length > 0)
      yield* mode === "link"
        ? sessionStore.linkSessions(localEdges, actor)
        : sessionStore.unlinkSessions(localEdges, actor)

    for (const [machine, edges] of remoteByMachine)
      yield* mode === "link" ? remote.link(machine, edges) : remote.unlink(machine, edges)

    return { edges: pairs.map(([from, to]) => ({ from: refOf(from), to: refOf(to) })) }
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
        run: Endpoint,
        ends: {
          readonly from: ReadonlyArray<Endpoint>
          readonly to: ReadonlyArray<Endpoint>
          readonly with: ReadonlyArray<Endpoint>
        },
        actor: Actor,
      ) => {
        const pairs = dedupePairs(
          [
            ...ends.from.map((from): readonly [Endpoint, Endpoint] => [from, run]),
            ...ends.to.map((to): readonly [Endpoint, Endpoint] => [run, to]),
            ...ends.with.flatMap((target): ReadonlyArray<readonly [Endpoint, Endpoint]> => [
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

export class Service extends Context.Service<Service, Interface>()("vibest/Edges") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [SessionStore.node, RemoteStore.node, Remote.node, Identity.node],
})
