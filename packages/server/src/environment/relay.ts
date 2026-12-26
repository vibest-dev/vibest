import { Environments } from "@vibest/core/environment/environments"
import type { Link } from "@vibest/core/environment/link"
import { PeerEvent } from "@vibest/core/environment/peer-event"
import { Host } from "@vibest/plugin/host"
import type { Environment } from "@vibest/schema/environment"
import { EventStream } from "@vibest/schema/event-stream"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Context, Duration, Effect, FiberMap, Layer, Match, Queue, type Scope, Stream } from "effect"

import { frame } from "../event-feed.ts"

export * as Relay from "./relay.ts"

const UPSTREAM_RETRY = Host.reconnectSchedule({ first: Environments.RETRY_FIRST, max: Duration.seconds(30) })

const RELAY_BACKLOG = 1024

export interface Interface {
  readonly open: (
    item: (change: EventStream.Change) => Effect.Effect<EventStream.Item>,
    types: ReadonlyArray<EventStream.Item["type"]> | undefined,
    sessionId: string | undefined,
  ) => Effect.Effect<Stream.Stream<string>, never, Scope.Scope>
}

export class Service extends Context.Service<Service, Interface>()("@vibest/server/Relay") {}

const make = Effect.gen(function* () {
  const environments = yield* Environments.Service

  const relayed = (
    environmentId: Environment.Id,
    item: EventStream.Item,
  ): Effect.Effect<EventStream.Item | undefined> =>
    item.type.startsWith("environment.")
      ? Effect.succeed(undefined)
      : PeerEvent.project(environments, environmentId, item)

  const open = (
    item: (change: EventStream.Change) => Effect.Effect<EventStream.Item>,
    types: ReadonlyArray<EventStream.Item["type"]> | undefined,
    sessionId: string | undefined,
  ) =>
    Effect.gen(function* () {
      const wanted = (type: string) =>
        sessionId === undefined && (types === undefined || types.length === 0 || types.some((t) => t === type))

      const ofSession = (item: EventStream.Item) =>
        sessionId === undefined || item.type === "server.connected" || EventStream.sessionOf(item) === sessionId

      const out = yield* Queue.bounded<string>(RELAY_BACKLOG)
      const upstreams = yield* FiberMap.make<Environment.Id>()
      const links = new Map<Environment.Id, Link.Link>()

      const follow = (environmentId: Environment.Id, link: Link.Link) =>
        link.events(types).pipe(
          Stream.runForEach((event) =>
            Effect.flatMap(relayed(environmentId, event), (shownItem) =>
              shownItem === undefined || !ofSession(shownItem) ? Effect.void : Queue.offer(out, frame(shownItem)),
            ),
          ),
          Effect.tap(() => Effect.logWarning("an environment's event stream ended; reconnecting", { environmentId })),
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.failCause(cause)
              : Effect.logWarning("an environment's event stream failed; reconnecting", { environmentId, cause }),
          ),
          Effect.repeat({ schedule: UPSTREAM_RETRY, while: () => links.get(environmentId) === link }),
          Effect.asVoid,
        )

      const sync = (environment: Environment.Info, link: Link.Link | undefined) =>
        Effect.gen(function* () {
          if (environment.status === "connected" && link !== undefined) {
            if (links.get(environment.environmentId) !== link) {
              links.set(environment.environmentId, link)
              yield* FiberMap.run(upstreams, environment.environmentId, follow(environment.environmentId, link), {
                startImmediately: true,
              })
            }

            return environment
          }

          links.delete(environment.environmentId)
          yield* FiberMap.remove(upstreams, environment.environmentId)

          return environment
        })

      const states = yield* environments.watchStates
      yield* Effect.forEach(states.initial, ({ environment, link }) => sync(environment, link), { discard: true })

      yield* states.changes.pipe(
        Stream.runForEach((change) =>
          Match.value(change).pipe(
            Match.tagsExhaustive({
              Updated: ({ environment, link }) =>
                sync(environment, link).pipe(
                  Effect.flatMap((environment) =>
                    wanted("environment.updated")
                      ? item({ type: "environment.updated", data: { environment } }).pipe(
                          Effect.flatMap((updated) => Queue.offer(out, frame(updated))),
                        )
                      : Effect.void,
                  ),
                ),
              Removed: ({ environmentId }) =>
                Effect.suspend(() => {
                  links.delete(environmentId)

                  return FiberMap.remove(upstreams, environmentId)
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
  deps: [Environments.node],
})
