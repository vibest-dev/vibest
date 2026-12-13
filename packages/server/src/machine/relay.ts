import { Address } from "@vibest/core/machine/address"
import type { Link } from "@vibest/core/machine/link"
import { Machines } from "@vibest/core/machine/machines"
import { SessionStore } from "@vibest/core/session/store"
import { Host } from "@vibest/plugin/host"
import { EventStream } from "@vibest/schema/event-stream"
import { Name as MachineName, type Machine } from "@vibest/schema/machine"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Context, Duration, Effect, FiberMap, Layer, Match, Queue, type Scope, Stream } from "effect"

import { frame } from "../event-feed.ts"

export * as Relay from "./relay.ts"

const UPSTREAM_RETRY = Host.reconnectSchedule({ first: Machines.RETRY_FIRST, max: Duration.seconds(30) })

const RELAY_BACKLOG = 1024

export interface Interface {
  readonly open: (
    item: (change: EventStream.Change) => Effect.Effect<EventStream.Item>,
    types: ReadonlyArray<EventStream.Item["type"]> | undefined,
  ) => Effect.Effect<Stream.Stream<string>, never, Scope.Scope>
}

export class Service extends Context.Service<Service, Interface>()("vibest/Relay") {}

const make = Effect.gen(function* () {
  const machines = yield* Machines.Service
  const sessionStore = yield* SessionStore.Service

  const viewed = (name: string, item: EventStream.Item) =>
    item.type === "session.updated"
      ? Effect.map(machines.viewSessions(name, [item.data.session]), ([session]) =>
          EventStream.onMachine(item, MachineName.make(name), session),
        )
      : Effect.succeed(EventStream.onMachine(item, MachineName.make(name)))

  const relayed = (name: string, item: EventStream.Item): Effect.Effect<EventStream.Item | undefined> =>
    item.type.startsWith("machine.")
      ? Effect.succeed(undefined)
      : Effect.flatMap(viewed(name, item), (shown) => Address.localized(sessionStore, name, shown))

  const open = (
    item: (change: EventStream.Change) => Effect.Effect<EventStream.Item>,
    types: ReadonlyArray<EventStream.Item["type"]> | undefined,
  ) =>
    Effect.gen(function* () {
      const wanted = (type: string) => types === undefined || types.length === 0 || types.some((t) => t === type)

      const out = yield* Queue.bounded<string>(RELAY_BACKLOG)
      const upstreams = yield* FiberMap.make<string>()
      const links = new Map<string, Link.Link>()

      const follow = (name: string, link: Link.Link) =>
        link.events(types).pipe(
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

      const sync = (machine: Machine.Info, link: Link.Link | undefined) =>
        Effect.gen(function* () {
          if (machine.status === "connected" && link !== undefined) {
            if (links.get(machine.name) !== link) {
              links.set(machine.name, link)
              yield* FiberMap.run(upstreams, machine.name, follow(machine.name, link), { startImmediately: true })
            }

            return machine
          }

          links.delete(machine.name)
          yield* FiberMap.remove(upstreams, machine.name)

          return machine
        })

      const states = yield* machines.watchStates
      yield* Effect.forEach(states.initial, ({ machine, link }) => sync(machine, link), { discard: true })

      yield* states.changes.pipe(
        Stream.runForEach((change) =>
          Match.value(change).pipe(
            Match.tagsExhaustive({
              Updated: ({ machine, link }) =>
                sync(machine, link).pipe(
                  Effect.flatMap((machine) =>
                    wanted("machine.updated")
                      ? item({ type: "machine.updated", data: { machine } }).pipe(
                          Effect.flatMap((updated) => Queue.offer(out, frame(updated))),
                        )
                      : Effect.void,
                  ),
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

      return Stream.fromQueue(out)
    })

  return Service.of({ open })
})

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Machines.node, SessionStore.node],
})
