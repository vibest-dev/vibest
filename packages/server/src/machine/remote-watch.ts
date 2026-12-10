import { withHeaders } from "@vibest/client/client"
import { Identity } from "@vibest/core/identity"
import { onMachine } from "@vibest/core/project/info"
import { SessionStore } from "@vibest/core/session/store"
import { Host } from "@vibest/plugin/host"
import { peerHeaders } from "@vibest/protocol/protocol"
import { type WatchEvent } from "@vibest/protocol/schemas"
import { address } from "@vibest/schema/id"
import type { ListedMachine } from "@vibest/schema/machine"
import type { Project } from "@vibest/schema/project"
import type { Session } from "@vibest/schema/session"
import { LayerNode } from "@vibest/util/layer-node"
import { Cause, Context, Duration, Effect, FiberMap, Layer, Match, Stream } from "effect"

import * as Listing from "../listing.ts"
import { watchFanout } from "../watch-feed.ts"
import { Address } from "./address.ts"
import { Line } from "./line.ts"
import { Machines } from "./machines.ts"

export * as RemoteWatch from "./remote-watch.ts"

const WATCH_RETRY = Host.reconnectSchedule({ first: Machines.RETRY_FIRST, max: Duration.seconds(30) })

interface Mirror {
  machine: ListedMachine
  link: Line.Link | undefined
  projects: Map<string, Project.Info>
  sessions: Map<string, Session.Info>
  statuses: Map<string, Session.Status>
}

const listedFor = (machine: ListedMachine, link: Line.Link | undefined): ListedMachine =>
  machine.status === "connected" && link !== undefined && !link.offered.has("watch.subscribe")
    ? {
        ...machine,
        status: "needs_update",
        why: `${machine.name} runs vibest ${link.version}, which has no watch.subscribe; ${link.advice}`,
      }
    : machine

const make = Effect.gen(function* () {
  const machines = yield* Machines.Service
  const self = yield* Identity.Service
  const sessionStore = yield* SessionStore.Service
  const scope = yield* Effect.scope
  const fanout = watchFanout()
  const fibers = yield* FiberMap.make<string>()
  const mirrors = new Map<string, Mirror>()

  const clearCached = (name: string, mirror: Mirror) =>
    Effect.uninterruptible(
      Effect.gen(function* () {
        const ended = Array.from(mirror.sessions.values())
        const removed = Array.from(mirror.projects.keys())
        mirror.sessions = new Map()
        mirror.statuses = new Map()
        mirror.projects = new Map()

        for (const session of ended)
          yield* fanout.publish(
            Listing.watchEvent({
              type: "session.removed",
              sessionId: session.sessionId,
              projectId: session.projectId,
              machine: name,
            }),
          )

        for (const id of removed)
          yield* fanout.publish(Listing.watchEvent({ type: "project.removed", projectId: id, machine: name }))
      }),
    )

  const here = (session: Session.Info): Session.Info => ({
    ...session,
    to: session.to.map((ref) => (ref.machine === self.id ? { sessionId: ref.sessionId } : ref)),
  })

  const shown = (name: string, sessions: ReadonlyArray<Session.Info>) =>
    Effect.flatMap(machines.viewSessions(name, sessions), (rows) =>
      Address.localized(sessionStore, name, rows.map(here)),
    )

  const shownStatuses = (name: string, statuses: ReadonlyArray<Session.Status>) =>
    Address.localized(
      sessionStore,
      name,
      statuses.map((status) => ({ ...status, machine: name })),
    )

  const relayHarnesses = (name: string) =>
    machines
      .ask(name, "harness.list", (client) => client["server.harness"]["harness.list"]())
      .pipe(
        Effect.flatMap(({ data }) =>
          Effect.forEach(
            data,
            (harness) => fanout.publish(Listing.watchEvent({ type: "harness.updated", harness, machine: name })),
            {
              discard: true,
            },
          ),
        ),
        Effect.catch((cause) => Effect.logWarning("remote harness rows not read", { machine: name, cause })),
      )

  const applyRemoteEvent = (name: string, mirror: Mirror, event: WatchEvent) =>
    Match.value(event).pipe(
      Match.discriminatorsExhaustive("type")({
        snapshot: ({ projects, sessions, statuses }) =>
          Effect.gen(function* () {
            const mappedSessions = yield* shown(name, sessions)
            const mappedStatuses = yield* shownStatuses(name, statuses)

            yield* Effect.uninterruptible(
              Effect.gen(function* () {
                const nextProjects = new Map<string, Project.Info>()
                const nextSessions = new Map<string, Session.Info>()
                const nextStatuses = new Map(mappedStatuses.map((status) => [status.sessionId, status]))

                for (const project of projects) nextProjects.set(project.projectId, onMachine(project, name))

                for (const session of mappedSessions) nextSessions.set(session.sessionId, session)

                const ended: Array<Session.Info> = []

                for (const [id, prev] of mirror.sessions) if (!nextSessions.has(id)) ended.push(prev)
                const removed = Array.from(mirror.projects.keys()).filter((id) => !nextProjects.has(id))
                mirror.projects = nextProjects
                mirror.sessions = nextSessions
                mirror.statuses = nextStatuses

                for (const prev of ended)
                  yield* fanout.publish(
                    Listing.watchEvent({
                      type: "session.removed",
                      sessionId: prev.sessionId,
                      projectId: prev.projectId,
                      machine: name,
                    }),
                  )

                for (const id of removed)
                  yield* fanout.publish(Listing.watchEvent({ type: "project.removed", projectId: id, machine: name }))

                for (const project of nextProjects.values())
                  yield* fanout.publish(Listing.watchEvent({ type: "project.updated", project }))

                for (const session of nextSessions.values())
                  yield* fanout.publish(Listing.watchEvent({ type: "session.updated", session }))

                for (const status of nextStatuses.values())
                  yield* fanout.publish(Listing.watchEvent({ type: "session.status", status }))
              }),
            )
            yield* relayHarnesses(name)
          }),
        "project.updated": ({ project }) => {
          const tagged = onMachine(project, name)
          mirror.projects.set(tagged.projectId, tagged)

          return fanout.publish(Listing.watchEvent({ type: "project.updated", project: tagged }))
        },
        "project.removed": ({ projectId }) => {
          mirror.projects.delete(projectId)

          return fanout.publish(Listing.watchEvent({ type: "project.removed", projectId, machine: name }))
        },
        "session.updated": ({ session }) =>
          Effect.gen(function* () {
            const [mapped] = yield* shown(name, [session])
            const tagged: Session.Info = mapped!
            mirror.sessions.set(tagged.sessionId, tagged)

            return yield* fanout.publish(Listing.watchEvent({ type: "session.updated", session: tagged }))
          }),
        "session.status": ({ status }) =>
          Effect.gen(function* () {
            const [tagged] = yield* shownStatuses(name, [status])
            mirror.statuses.set(tagged!.sessionId, tagged!)

            return yield* fanout.publish(Listing.watchEvent({ type: "session.status", status: tagged! }))
          }),
        "session.removed": ({ sessionId, projectId }) => {
          mirror.sessions.delete(address(name, sessionId))
          mirror.statuses.delete(address(name, sessionId))

          return fanout.publish(
            Listing.watchEvent({
              type: "session.removed",
              sessionId: address(name, sessionId),
              projectId,
              machine: name,
            }),
          )
        },
        "machine.updated": () => Effect.void,
        "machine.removed": () => Effect.void,
        "harness.updated": ({ harness }) =>
          fanout.publish(Listing.watchEvent({ type: "harness.updated", harness, machine: name })),
      }),
    )

  const watchRemote = (name: string, mirror: Mirror, link: Line.Link) =>
    link
      .stream(Stream.unwrap(withHeaders(link.client["server.watch"]["watch.subscribe"](), peerHeaders(self.id))))
      .pipe(
        Stream.runForEach((event) => applyRemoteEvent(name, mirror, event)),
        Effect.tap(() => Effect.logWarning("remote watch stream ended; reconnecting", { machine: name })),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.failCause(cause)
            : Effect.logWarning("remote watch stream failed; reconnecting", { machine: name, cause }),
        ),
        Effect.repeat({ schedule: WATCH_RETRY, while: () => mirror.link === link }),
        Effect.asVoid,
      )

  const syncMachine = (rawMachine: ListedMachine, link: Line.Link | undefined) =>
    Effect.gen(function* () {
      const shown = listedFor(rawMachine, link)
      const existing = mirrors.get(shown.name)

      if (existing !== undefined && shown.statusChangedAt < existing.machine.statusChangedAt) return

      const mirror: Mirror = existing ?? {
        machine: shown,
        link: undefined,
        projects: new Map(),
        sessions: new Map(),
        statuses: new Map(),
      }

      const sameConnected =
        shown.status === "connected" &&
        link !== undefined &&
        mirror.link === link &&
        mirror.machine.status === "connected"

      mirror.machine = shown
      mirrors.set(shown.name, mirror)

      if (shown.status === "connected" && link !== undefined) {
        if (!sameConnected) {
          mirror.link = link
          yield* FiberMap.run(fibers, shown.name, watchRemote(shown.name, mirror, link), { startImmediately: true })
        }

        yield* fanout.publish(Listing.watchEvent({ type: "machine.updated", machine: shown }))

        return
      }

      mirror.link = undefined
      yield* FiberMap.remove(fibers, shown.name)
      yield* fanout.publish(Listing.watchEvent({ type: "machine.updated", machine: shown }))
    })

  const removeMachine = (name: string) =>
    Effect.gen(function* () {
      yield* FiberMap.remove(fibers, name)
      const mirror = mirrors.get(name)

      if (mirror !== undefined) {
        yield* clearCached(name, mirror)
        mirrors.delete(name)
      }

      yield* fanout.publish(Listing.watchEvent({ type: "machine.removed", machine: name }))
    })

  const watched = yield* machines.watchStates

  for (const { machine, link } of watched.initial) yield* syncMachine(machine, link)

  yield* watched.changes.pipe(
    Stream.runForEach((change) =>
      Match.value(change).pipe(
        Match.tagsExhaustive({
          Updated: ({ machine, link }) => syncMachine(machine, link),
          Removed: ({ name }) => removeMachine(name),
        }),
      ),
    ),
    Effect.forkIn(scope, { startImmediately: true }),
  )

  return {
    snapshot: Effect.sync(() => {
      const projects: Array<Project.Info> = []
      const sessions: Array<Session.Info> = []
      const statuses: Array<Session.Status> = []
      const listedMachines: Array<ListedMachine> = []

      for (const mirror of mirrors.values()) {
        listedMachines.push(mirror.machine)
        projects.push(...mirror.projects.values())
        sessions.push(...mirror.sessions.values())
        statuses.push(...mirror.statuses.values())
      }

      return { projects, sessions, statuses, machines: listedMachines }
    }),
    subscribe: fanout.subscribe,
  }
})

export type Interface = Effect.Success<typeof make>

export class Service extends Context.Service<Service, Interface>()("vibest/RemoteWatch") {}

export const layer = Layer.effect(Service, make)

export const node = LayerNode.make({
  service: Service,
  layer,
  deps: [Machines.node, Identity.node, SessionStore.node],
})
