import { withHeaders } from "@vibest/client/client"
import { Identity } from "@vibest/core/identity"
import { SessionStore } from "@vibest/core/session/store"
import { Host } from "@vibest/plugin/host"
import type { EventStream } from "@vibest/protocol/event-stream"
import { peerHeaders } from "@vibest/protocol/protocol"
import type { WatchSession } from "@vibest/protocol/schemas"
import { address } from "@vibest/schema/id"
import type { ListedMachine } from "@vibest/schema/machine"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Context, Duration, Effect, FiberMap, Layer, Match, Queue, type Scope, Stream } from "effect"

import { frame } from "../event-feed.ts"
import { Address } from "./address.ts"
import type { Line } from "./line.ts"
import { Machines } from "./machines.ts"

export * as Relay from "./relay.ts"

const UPSTREAM_RETRY = Host.reconnectSchedule({ first: Machines.RETRY_FIRST, max: Duration.seconds(30) })

const RELAY_BACKLOG = 1024

export const listedFor = (machine: ListedMachine, link: Line.Link | undefined): ListedMachine =>
  machine.status === "connected" && link !== undefined && !link.offered.has("event.subscribe")
    ? {
        ...machine,
        status: "needs_update",
        why: `${machine.name} runs vibest ${link.version}, which has no event.subscribe; ${link.advice}`,
      }
    : machine

export interface Opened {
  readonly machines: ReadonlyArray<ListedMachine>
  readonly frames: Stream.Stream<string>
}

export interface Interface {
  readonly open: (
    item: (change: EventStream.Change) => Effect.Effect<EventStream.Item>,
  ) => Effect.Effect<Opened, never, Scope.Scope>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Relay") {}

const make = Effect.gen(function* () {
  const machines = yield* Machines.Service
  const self = yield* Identity.Service
  const sessionStore = yield* SessionStore.Service

  const here = (session: WatchSession): WatchSession => ({
    ...session,
    to: session.to.map((ref) => (ref.machine === self.id ? { sessionId: ref.sessionId } : ref)),
  })

  const shown = (name: string, sessions: ReadonlyArray<WatchSession>) =>
    Effect.flatMap(machines.viewSessions(name, sessions), (rows) =>
      Address.localized(sessionStore, name, rows.map(here)),
    )

  const relayed = (name: string, item: EventStream.Item): Effect.Effect<EventStream.Item | undefined> => {
    const at = { machine: name }

    if (item.type.startsWith("machine.")) return Effect.succeed(undefined)

    if (item.type === "server.connected")
      return Effect.map(shown(name, item.data.sessions), (sessions) => ({
        ...item,
        ...at,
        data: {
          ...item.data,
          projects: item.data.projects.map((project) => ({ ...project, ...at })),
          sessions,
          machines: [],
        },
      }))

    if (item.type === "session.updated")
      return Effect.map(shown(name, [item.data.session]), ([session]) => ({
        ...item,
        ...at,
        data: { session: session! },
      }))

    if (item.type === "project.updated")
      return Effect.succeed({ ...item, ...at, data: { project: { ...item.data.project, ...at } } })

    if (item.type === "session.removed")
      return Effect.succeed({ ...item, ...at, data: { ...item.data, sessionId: address(name, item.data.sessionId) } })

    return Effect.map(Address.localized(sessionStore, name, item), (localized) => ({ ...localized, ...at }))
  }

  const open = (item: (change: EventStream.Change) => Effect.Effect<EventStream.Item>) =>
    Effect.gen(function* () {
      const out = yield* Queue.bounded<string>(RELAY_BACKLOG)
      const upstreams = yield* FiberMap.make<string>()
      const links = new Map<string, Line.Link>()

      const follow = (name: string, link: Line.Link) =>
        link
          .stream(Stream.unwrap(withHeaders(link.client["server.event"]["event.subscribe"](), peerHeaders(self.id))))
          .pipe(
            Stream.runForEach((event) =>
              Effect.flatMap(relayed(name, event), (shownItem) =>
                shownItem === undefined ? Effect.void : Queue.offer(out, frame(shownItem)),
              ),
            ),
            Effect.tap(() => Effect.logWarning("a machine's event stream ended; reconnecting", { machine: name })),
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.failCause(cause)
                : Effect.logWarning("a machine's event stream failed; reconnecting", { machine: name, cause }),
            ),
            Effect.repeat({ schedule: UPSTREAM_RETRY, while: () => links.get(name) === link }),
            Effect.asVoid,
          )

      const sync = (machine: ListedMachine, link: Line.Link | undefined) =>
        Effect.gen(function* () {
          const listed = listedFor(machine, link)

          if (listed.status === "connected" && link !== undefined) {
            if (links.get(listed.name) !== link) {
              links.set(listed.name, link)
              yield* FiberMap.run(upstreams, listed.name, follow(listed.name, link), { startImmediately: true })
            }

            return listed
          }

          links.delete(listed.name)
          yield* FiberMap.remove(upstreams, listed.name)

          return listed
        })

      const states = yield* machines.watchStates
      const initial = yield* Effect.forEach(states.initial, ({ machine, link }) => sync(machine, link))

      yield* states.changes.pipe(
        Stream.runForEach((change) =>
          Match.value(change).pipe(
            Match.tagsExhaustive({
              Updated: ({ machine, link }) =>
                sync(machine, link).pipe(
                  Effect.flatMap((listed) => item({ type: "machine.updated", data: { machine: listed } })),
                  Effect.flatMap((updated) => Queue.offer(out, frame(updated))),
                ),
              Removed: ({ name }) =>
                Effect.suspend(() => {
                  links.delete(name)

                  return FiberMap.remove(upstreams, name)
                }),
            }),
          ),
        ),
        Effect.forkScoped,
      )

      return { machines: initial, frames: Stream.fromQueue(out) }
    })

  return Service.of({ open })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Machines.node, Identity.node, SessionStore.node],
})
