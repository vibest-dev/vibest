import { assert, describe, it } from "@effect/vitest"
import { cliHeaders, connect } from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { withHeaders } from "@vibest/client/unix-http"
import { Identity } from "@vibest/core/identity"
import { SessionStore } from "@vibest/core/session/store"
import { Plugin } from "@vibest/plugin/effect"
import { REMOTE_CALLS } from "@vibest/protocol/access"
import { EventDeliveryFailed } from "@vibest/protocol/errors"
import { EventStream } from "@vibest/protocol/event-stream"
import { EventGroup } from "@vibest/protocol/groups/event"
import { HarnessGroup } from "@vibest/protocol/groups/harness"
import { RemoteGroup } from "@vibest/protocol/groups/remote"
import { ServerGroup } from "@vibest/protocol/groups/server"
import {
  AdmissionMiddleware,
  DefectMiddleware,
  Caller,
  CallerMiddleware,
  ProtocolMiddleware,
  RemoteCallsMiddleware,
  SchemaErrorMiddleware,
  StableCallerMiddleware,
  StableSchemaErrorMiddleware,
} from "@vibest/protocol/middleware"
import { GENERATION, peerHeaders } from "@vibest/protocol/protocol"
import type { ProjectRow, WatchSession } from "@vibest/protocol/schemas"
import { randomId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import type { HarnessInfo } from "@vibest/schema/session"
import { CallerGuardsLive } from "@vibest/server/gates"
import { makeRepository, newSessionId, projectOf, tempDirectory, until, untilVirtual } from "@vibest/testkit/fakes"
import { Net, served } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Deferred, Effect, Layer, Queue, Schema, Stream } from "effect"
import { Etag, HttpPlatform, HttpRouter } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"

const makeStack = (net: Net, plugins: ReadonlyArray<Plugin.Plugin> = []) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(served({ transport: net.transport(), plugins }))
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideContext(effect, context)
    const layout = yield* run(Layout)
    const raw = yield* connect(layout.socket)
    const cli = <A, E>(effect: Effect.Effect<A, E>) => withHeaders(effect, cliHeaders())

    return { context, run, layout, raw, cli, id: (yield* run(Identity.Service)).id }
  })

type Item = EventStream.Item

type Of<T extends Item["type"]> = Extract<Item, { type: T }>

const eventStream = (raw: Effect.Success<ReturnType<typeof connect>>, headers: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<Item>()
    yield* withHeaders(raw["server.event"]["event.subscribe"](), headers).pipe(
      Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Queue.offer(events, event)))),
      Effect.forkScoped,
    )

    const next = <A extends Item>(match: (event: Item) => event is A) =>
      Effect.gen(function* () {
        for (;;) {
          const event = yield* Queue.take(events)

          if (match(event)) return event
        }
      }).pipe(Effect.timeout("10 seconds"), Effect.orDie)

    return { next }
  })

const isConnected = (e: Item): e is Of<"server.connected"> => e.type === "server.connected"

const connectedFrom =
  (machine: string | undefined) =>
  (e: Item): e is Of<"server.connected"> =>
    isConnected(e) && e.machine === machine

const decodeItem = Schema.decodeUnknownSync(EventStream.Item)

const item = <T extends Item["type"]>(type: T, data: Of<T>["data"]): Item =>
  decodeItem({ eventId: "evt_00000000000aRelayed0000000", createdAt: 1000, type, data })

const remoteSession = (sessionId: string, projectId: string, name: string) => ({
  sessionId,
  title: name,
  agent: "general",
  issues: [],
  harness: "pi",
  provider: null,
  model: null,
  status: "idle" as const,
  startedAt: 1000,
  exitedAt: null,
  exitReason: null,
  waiting: false,
  archivedAt: null,
  projectId,
  runtime: "herdr",
  terminal: { runtime: "herdr", target: { id: `r/${name}` } },
  worktree: `/remote/${name}`,
  repositoryRoot: `/remote/${name}`,
  git: null,
  createdAt: 1000,
  lastActiveAt: 1000,
  task: null,
  execution: null,
  parentSessionId: null,
  finishedTurns: null,
  to: [],
})

const remoteProject = (id: string) => ({
  projectId: id,
  directory: `/remote/${id}`,
  status: "idle" as const,
  repositories: [],
  openAttentionCount: 0,
})

const FakeRemoteApi = HttpApi.make("fake-remote").add(ServerGroup).add(RemoteGroup).add(EventGroup).add(HarnessGroup)

const remoteConnected = (
  projects: ReadonlyArray<ProjectRow>,
  sessions: ReadonlyArray<WatchSession>,
  harnesses: ReadonlyArray<HarnessInfo> = [],
) => item("server.connected", { projects, sessions, machines: [], harnesses })

const remoteHarness = (listedAt: number): HarnessInfo => ({
  harnessId: "pi",
  binary: "pi",
  status: { type: "available" },
  listing: { type: "listed", listedAt },
})

const fakeRemoteSocket = (options: {
  readonly generation?: number | undefined
  readonly version: string
  readonly events?: boolean
  readonly id?: string
  readonly subscribe?: () => Stream.Stream<Item, EventDeliveryFailed>
}) =>
  Effect.gen(function* () {
    const dir = yield* tempDirectory("vibest-fake-remote-")
    const socket = `${dir}/remote.sock`
    const remoteId = options.id ?? randomId()

    const serverHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.server", (handlers) =>
      handlers
        .handle("server.ping", () =>
          Effect.succeed({
            version: options.version,
            ...(options.generation !== undefined && { generation: options.generation }),
            remote: [...REMOTE_CALLS].filter((op) => options.events === true || op !== "event.subscribe"),
          }),
        )
        .handle("server.stop", () => Effect.die("unused"))
        .handle("server.concurrency", () => Effect.die("unused"))
        .handle("server.requests", () => Effect.die("unused")),
    )

    const remoteHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.remote", (handlers) =>
      handlers
        .handle("remote.hello", () =>
          Effect.succeed({ machineId: remoteId, name: "legacy-box", version: options.version, runtimes: [] }),
        )
        .handle("remote.outbox", () => Effect.succeed(Stream.never))
        .handle("remote.ack", () => Effect.void)
        .handle("remote.run", () => Effect.die("unused"))
        .handle("remote.link", () => Effect.die("unused"))
        .handle("remote.unlink", () => Effect.die("unused")),
    )

    const eventHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.event", (handlers) =>
      handlers.handle("event.subscribe", () => Effect.succeed(options.subscribe ? options.subscribe() : Stream.never)),
    )

    const harnessHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.harness", (handlers) =>
      handlers
        .handle("harness.list", () => Effect.die("unused"))
        .handle("harness.get", () => Effect.die("unused"))
        .handle("harness.models", () => Effect.die("unused"))
        .handle("harness.setup", () => Effect.die("unused"))
        .handle("harness.install", () => Effect.die("unused")),
    )

    const noopMiddleware = Layer.mergeAll(
      Layer.succeed(AdmissionMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(ProtocolMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(RemoteCallsMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(DefectMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(SchemaErrorMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(StableSchemaErrorMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(CallerMiddleware, (httpEffect) =>
        Effect.provideService(httpEffect, Caller, { _tag: "Cli" as const }),
      ),
      Layer.succeed(StableCallerMiddleware, (httpEffect) =>
        Effect.provideService(httpEffect, Caller, { _tag: "Cli" as const }),
      ),
    )

    const apiLayer = HttpApiBuilder.layer(FakeRemoteApi).pipe(
      Layer.provide(Layer.mergeAll(serverHandlers, remoteHandlers, eventHandlers, harnessHandlers)),
      Layer.provide(CallerGuardsLive),
      Layer.provide(noopMiddleware),
    )

    const server = HttpRouter.serve(apiLayer).pipe(
      Layer.provide(Platform.httpServer(socket)),
      Layer.provide(Layer.merge(HttpPlatform.layer, Etag.layerWeak)),
    )

    yield* Effect.forkScoped(Layer.launch(server))
    yield* until(
      Effect.flatMap(SocketConnector.Service, (dial) =>
        dial(socket).pipe(
          Effect.scoped,
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ),
      ),
      (ready) => ready,
    )

    return { socket, remoteId }
  })

describe("the event stream with remote machines", () => {
  it.effect(
    "a connected machine's events follow the local server.connected with machine set; a peer's subscription stays local",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* makeStack(net)
        const b = yield* makeStack(net)
        net.route("a-host", a.layout.socket)
        net.route("b-host", b.layout.socket)

        const bRepo = yield* b.run(makeRepository)
        const bProject = yield* b.run(projectOf(bRepo))

        const bEntry = yield* b.run(
          Effect.flatMap(SessionStore.Service, (sessionStore) =>
            sessionStore.startRoot(
              bProject,
              "pi",
              false,
              { runtime: "herdr", target: { id: "b/p1" } },
              { agent: "coordinator", projectDirectory: bRepo },
            ),
          ),
        )

        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "box2", target: "b-host" } }))
        yield* b.cli(b.raw["server.machine"]["machine.add"]({ payload: { name: "box1", target: "a-host" } }))
        yield* until(a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))), (rows) =>
          rows.some((row) => row.name === "box2" && row.status === "connected"),
        )

        const peer = yield* eventStream(a.raw, peerHeaders(b.id))
        const peerConnected = yield* peer.next(isConnected)
        assert.isUndefined(peerConnected.machine)
        assert.deepStrictEqual(peerConnected.data.machines, [])
        assert.isFalse(peerConnected.data.projects.some((p) => p.machine !== undefined))
        assert.isFalse(peerConnected.data.sessions.some((s) => s.machine !== undefined))

        const cli = yield* eventStream(a.raw, cliHeaders())
        const first = yield* cli.next(isConnected)
        assert.isUndefined(first.machine)
        assert.isTrue(first.data.machines.some((m) => m.name === "box2" && m.status === "connected"))

        const relayed = yield* cli.next(connectedFrom("box2"))
        assert.deepStrictEqual(relayed.data.machines, [])
        assert.isTrue(relayed.data.projects.some((p) => p.projectId === bProject && p.machine === "box2"))
        assert.isTrue(
          relayed.data.sessions.some(
            (s) => s.sessionId === `box2/${bEntry.sessionId}` && s.projectId === bProject && s.machine === "box2",
          ),
        )

        const bSub = newSessionId()
        yield* b.run(
          Effect.flatMap(SessionStore.Service, (sessionStore) =>
            sessionStore.insertSession(
              {
                id: bSub,
                agent: "general",
                harnessId: "pi",
                harnessSessionId: null,
                name: "remote-worker",
                runtime: "herdr",
                terminal: { id: "b/p2" },
                status: "working",
                startedAt: 1000,
                createdAt: 1000,
                lastActiveAt: 1000,
                executionState: "open",
                executionPromptedAt: 1000,
                provider: null,
                model: null,
                exitedAt: null,
              },
              bProject,
              { cwd: bRepo },
            ),
          ),
        )

        const added = yield* cli.next(
          (e): e is Of<"session.updated"> =>
            e.type === "session.updated" &&
            e.machine === "box2" &&
            e.data.session.sessionId === `box2/${bSub}` &&
            e.data.session.machine === "box2",
        )

        assert.strictEqual(added.data.session.projectId, bProject)

        yield* b.cli(b.raw["server.session"]["session.archive"]({ params: { sessionId: bSub }, payload: {} }))

        const archived = yield* cli.next(
          (e): e is Of<"session.archived"> =>
            e.type === "session.archived" && e.machine === "box2" && e.data.sessionId === `box2/${bSub}`,
        )

        assert.strictEqual(archived.durable.aggregateId, `box2/${bSub}`)

        yield* a.cli(a.raw["server.machine"]["machine.remove"]({ params: { machine: "box2" } }))

        const removed = yield* cli.next(
          (e): e is Of<"machine.removed"> => e.type === "machine.removed" && e.data.name === "box2",
        )

        assert.isUndefined(removed.machine)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a connected machine whose stream never answers does not hold back the local server.connected", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* makeStack(net)
      const asked = yield* Deferred.make<void>()

      const remote = yield* fakeRemoteSocket({
        generation: GENERATION,
        version: "0.0.2-dev",
        events: true,
        subscribe: () => Stream.unwrap(Deferred.succeed(asked, undefined).pipe(Effect.as(Stream.never))),
      })

      net.route("hung-host", remote.socket)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "hung-box", target: "hung-host" } }))

      const events = yield* eventStream(a.raw, cliHeaders())
      const connected = yield* events.next(isConnected)
      yield* Deferred.await(asked)

      assert.strictEqual(connected.data.machines.find((m) => m.name === "hung-box")?.status, "connected")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("an offline machine never holds back the local server.connected", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* makeStack(net)
      const remote = yield* fakeRemoteSocket({ generation: GENERATION, version: "0.0.2-dev", events: true })
      net.route("offline-host", remote.socket)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "offline-box", target: "offline-host" } }))

      net.fail("offline-host", 255, "ssh: connect to host offline-host port 22: Connection refused")
      yield* net.cutAll("offline-host")
      yield* until(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )

      const startedAt = Date.now()
      const events = yield* eventStream(a.raw, cliHeaders())
      const connected = yield* events.next(isConnected)
      const elapsedMs = Date.now() - startedAt

      assert.isBelow(elapsedMs, 2_000)
      const offline = connected.data.machines.find((m) => m.name === "offline-box")
      assert.isDefined(offline)
      assert.strictEqual(offline!.status, "unreachable")
      assert.isNotEmpty(offline!.why ?? "")
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("an incompatible machine (no event.subscribe, then no generation) shows needs_update with the advice", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* makeStack(net)
      const oldRemote = yield* fakeRemoteSocket({ generation: GENERATION, version: "0.0.0-alpha", events: false })

      net.route("old-host", oldRemote.socket)
      yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "old-box", target: "old-host" } }))

      const events = yield* eventStream(a.raw, cliHeaders())
      const connected = yield* events.next(isConnected)
      const oldBox = connected.data.machines.find((m) => m.name === "old-box")
      assert.isDefined(oldBox)
      assert.strictEqual(oldBox!.status, "needs_update")
      assert.include(oldBox!.why ?? "", "which has no event.subscribe; run vibest machine upgrade old-box")

      const mismatchRemote = yield* fakeRemoteSocket({ version: "0.0.0-mismatch" })
      net.route("old-host", mismatchRemote.socket)
      yield* net.cutAll("old-host")
      yield* untilVirtual(
        a.cli(a.raw["server.machine"]["machine.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "needs_update",
      )

      const mismatched = yield* events.next(
        (e): e is Of<"machine.updated"> =>
          e.type === "machine.updated" &&
          e.data.machine.name === "old-box" &&
          e.data.machine.status === "needs_update" &&
          (e.data.machine.why ?? "").includes("generation none"),
      )

      assert.include(mismatched.data.machine.why ?? "", `this machine ${GENERATION}`)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a machine's stream that fails is subscribed again, and its new server.connected replaces what it showed before",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* makeStack(net)
        const p1 = "prj_000000000001RemoteProject1"
        const s1 = newSessionId()
        const p2 = "prj_000000000002RemoteProject2"
        const s2 = newSessionId()
        let attempts = 0

        const remote = yield* fakeRemoteSocket({
          generation: GENERATION,
          version: "0.0.2-dev",
          events: true,
          subscribe: () => {
            attempts++

            return attempts === 1
              ? Stream.concat(
                  Stream.make(remoteConnected([remoteProject(p1)], [remoteSession(s1, p1, "sess-1")])),
                  Stream.fail(new EventDeliveryFailed({ reason: "lagged", message: "simulated lag on remote" })),
                )
              : Stream.concat(
                  Stream.make(remoteConnected([remoteProject(p2)], [remoteSession(s2, p2, "sess-2")])),
                  Stream.never,
                )
          },
        })

        const seen: Array<Item> = []
        yield* a.cli(a.raw["server.event"]["event.subscribe"]()).pipe(
          Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
          Effect.forkScoped,
        )

        const shown = Effect.sync(() =>
          seen.flatMap((e) =>
            connectedFrom("laggy-box")(e)
              ? [
                  {
                    sessions: e.data.sessions.map((s) => s.sessionId),
                    projects: e.data.projects.map((p) => [p.projectId, p.machine]),
                  },
                ]
              : [],
          ),
        )

        net.route("laggy-host", remote.socket)
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "laggy-box", target: "laggy-host" } }))
        yield* untilVirtual(shown, (rows) => rows.length === 2)
        assert.deepStrictEqual(yield* shown, [
          { sessions: [`laggy-box/${s1}`], projects: [[p1, "laggy-box"]] },
          { sessions: [`laggy-box/${s2}`], projects: [[p2, "laggy-box"]] },
        ])
        assert.isAtLeast(attempts, 2)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "a machine's harness rows arrive in its server.connected and as harness.updated, tagged with machine, and again after it reconnects",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* makeStack(net)
        let subscribes = 0

        const remote = yield* fakeRemoteSocket({
          generation: GENERATION,
          version: "0.0.2-dev",
          events: true,
          subscribe: () => {
            subscribes++
            const connected = remoteConnected([], [], [remoteHarness(subscribes)])

            return subscribes === 1
              ? Stream.concat(
                  Stream.make(connected, item("harness.updated", { harness: remoteHarness(100) })),
                  Stream.never,
                )
              : Stream.concat(Stream.make(connected), Stream.never)
          },
        })

        const seen: Array<Item> = []
        yield* a.cli(a.raw["server.event"]["event.subscribe"]()).pipe(
          Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
          Effect.forkScoped,
        )

        const harnessRows = Effect.sync(() =>
          seen
            .flatMap((e) =>
              e.machine !== "hb"
                ? []
                : e.type === "harness.updated"
                  ? [e.data.harness]
                  : e.type === "server.connected"
                    ? e.data.harnesses
                    : [],
            )
            .flatMap((h) => (h.listing.type === "listed" ? [`${h.harnessId} ${h.listing.listedAt}`] : [])),
        )

        const machineState = (state: string) =>
          Effect.sync(() =>
            seen.some(
              (e) => e.type === "machine.updated" && e.data.machine.name === "hb" && e.data.machine.status === state,
            ),
          )

        net.route("hb-host", remote.socket)
        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "hb", target: "hb-host" } }))
        yield* untilVirtual(harnessRows, (rows) => rows.length === 2)
        assert.deepStrictEqual(yield* harnessRows, ["pi 1", "pi 100"])

        net.fail("hb-host", 255, "ssh: connect to host hb-host port 22: Connection refused")
        yield* net.cutAll("hb-host")
        yield* untilVirtual(machineState("unreachable"), (ok) => ok)
        assert.deepStrictEqual(yield* harnessRows, ["pi 1", "pi 100"])

        net.route("hb-host", remote.socket)
        yield* untilVirtual(harnessRows, (rows) => rows.length === 3)
        assert.deepStrictEqual(yield* harnessRows, ["pi 1", "pi 100", "pi 2"])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "Get, List, and the event stream all return identical hc addresses (bare default socket, secondary @socket, and remote machine/address)",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const unused = () => Effect.die(new Error("unused"))

        const fakeHcPlugin = (id: string, coreId: string, mirrorName?: string) =>
          Plugin.define({
            id: `fake-hc-${id}`,
            effect: (ctx) =>
              ctx.runtime.transform((editor) =>
                editor.add({
                  id: "hc",
                  status: () => Effect.succeed({ status: "online" as const }),
                  open: unused,
                  send: unused,
                  read: unused,
                  process: unused,
                  close: unused,
                  events: Stream.never,
                  link: () => Effect.succeed({ core: coreId }),
                  locate: (_peer, sessions) =>
                    Effect.succeed(
                      mirrorName === undefined
                        ? { missing: true, terminals: new Map() }
                        : {
                            missing: false,
                            as: mirrorName,
                            terminals: new Map(
                              [...sessions.entries()].map(([sessionId, remoteTarget]) => [
                                sessionId,
                                { address: `${mirrorName}/${remoteTarget["address"]}` },
                              ]),
                            ),
                          },
                    ),
                }),
              ),
          })

        const a = yield* makeStack(net, [fakeHcPlugin("a", "core-a", "mac-mini")])
        const b = yield* makeStack(net, [fakeHcPlugin("b", "core-b")])
        net.route("b-host", b.layout.socket)

        const aRepo = yield* a.run(makeRepository)
        const aProject = yield* a.run(projectOf(aRepo))

        const aEntry = yield* a.run(
          Effect.flatMap(SessionStore.Service, (sessionStore) =>
            sessionStore.startRoot(
              aProject,
              "pi",
              false,
              { runtime: "hc", target: { address: "t1pk" } },
              { agent: "coordinator", projectDirectory: aRepo },
            ),
          ),
        )

        const aSecondaryId = newSessionId()
        yield* a.run(
          Effect.flatMap(SessionStore.Service, (sessionStore) =>
            sessionStore.insertSession(
              {
                id: aSecondaryId,
                agent: "general",
                harnessId: "pi",
                harnessSessionId: null,
                name: "secondary-socket",
                runtime: "hc",
                terminal: { address: "t2", socket: "/other.sock" },
                status: "idle",
                startedAt: 1000,
                createdAt: 1000,
                lastActiveAt: 1000,
                executionState: "succeeded",
                executionPromptedAt: 1000,
                provider: null,
                model: null,
                exitedAt: null,
              },
              aProject,
              { cwd: aRepo },
            ),
          ),
        )

        const bRepo = yield* b.run(makeRepository)
        const bProject = yield* b.run(projectOf(bRepo))

        const bRemoteId = newSessionId()
        yield* b.run(
          Effect.flatMap(SessionStore.Service, (sessionStore) =>
            sessionStore.insertSession(
              {
                id: bRemoteId,
                agent: "general",
                harnessId: "pi",
                harnessSessionId: null,
                name: "remote-hc",
                runtime: "hc",
                terminal: { address: "t9pk" },
                status: "idle",
                startedAt: 1000,
                createdAt: 1000,
                lastActiveAt: 1000,
                executionState: "succeeded",
                executionPromptedAt: 1000,
                provider: null,
                model: null,
                exitedAt: null,
              },
              bProject,
              { cwd: bRepo, origin: { machineId: a.id, projectId: aProject, sessionId: aEntry.sessionId } },
            ),
          ),
        )

        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "mac-mini", target: "b-host" } }))

        const events = yield* eventStream(a.raw, cliHeaders())
        const local = yield* events.next(connectedFrom(undefined))

        const remote = yield* events.next(
          (e): e is Of<"server.connected"> =>
            connectedFrom("mac-mini")(e) &&
            e.data.sessions.some((s) => s.sessionId === `mac-mini/${bRemoteId}` && s.terminal !== null),
        )

        const sessions = [...local.data.sessions, ...remote.data.sessions]

        const listed = yield* withHeaders(
          a.raw["server.session"]["session.list"]({ headers: {}, query: {} }),
          cliHeaders(aProject),
        )

        const gotLocal = yield* a.cli(
          a.raw["server.session"]["session.get"]({ params: { sessionId: aEntry.sessionId } }),
        )

        const gotSecondary = yield* a.cli(
          a.raw["server.session"]["session.get"]({ params: { sessionId: aSecondaryId } }),
        )

        const gotRemote = yield* withHeaders(
          a.raw["server.session"]["session.get"]({ params: { sessionId: `mac-mini/${bRemoteId}` } }),
          cliHeaders(aProject),
        )

        const expectedLocal = { runtime: "hc", target: { address: "t1pk" } }
        const expectedSecondary = { runtime: "hc", target: { address: "t2", socket: "/other.sock" } }
        const expectedRemote = { runtime: "hc", target: { address: "mac-mini/t9pk" } }

        assert.deepStrictEqual(sessions.find((s) => s.sessionId === aEntry.sessionId)?.terminal, expectedLocal)
        assert.deepStrictEqual(listed.data.find((s) => s.sessionId === aEntry.sessionId)?.terminal, expectedLocal)
        assert.deepStrictEqual(gotLocal?.terminal, expectedLocal)

        assert.deepStrictEqual(sessions.find((s) => s.sessionId === aSecondaryId)?.terminal, expectedSecondary)
        assert.deepStrictEqual(listed.data.find((s) => s.sessionId === aSecondaryId)?.terminal, expectedSecondary)
        assert.deepStrictEqual(gotSecondary?.terminal, expectedSecondary)

        assert.deepStrictEqual(sessions.find((s) => s.sessionId === `mac-mini/${bRemoteId}`)?.terminal, expectedRemote)
        assert.deepStrictEqual(
          listed.data.find((s) => s.sessionId === `mac-mini/${bRemoteId}` && s.machine === "mac-mini")?.terminal,
          expectedRemote,
        )
        assert.deepStrictEqual(gotRemote?.terminal, expectedRemote)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
