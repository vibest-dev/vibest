import { assert, describe, it } from "@effect/vitest"
import { cliHeaders, connect } from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { withHeaders } from "@vibest/client/unix-http"
import { Bus, SessionChanged } from "@vibest/core/bus"
import { Identity } from "@vibest/core/identity"
import { SessionStore } from "@vibest/core/session/store"
import { Plugin } from "@vibest/plugin/builtin"
import { REMOTE_CALLS } from "@vibest/protocol/access"
import { EventDeliveryFailed } from "@vibest/protocol/errors"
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
import { Environment } from "@vibest/schema/environment"
import { EventStream } from "@vibest/schema/event-stream"
import { ENVIRONMENT_ID_HEADER, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { randomId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { Project } from "@vibest/schema/project"
import type { HarnessInfo } from "@vibest/schema/session"
import { Session } from "@vibest/schema/session"
import { PROTOCOL } from "@vibest/schema/version"
import { CallerGuardsLive } from "@vibest/server/gates"
import { makeRepository, newSessionId, projectOf, tempDirectory, until, untilVirtual } from "@vibest/testkit/fakes"
import { machineName, Net, served, ssh } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Deferred, Effect, FileSystem, Layer, Queue, Schema, Stream } from "effect"
import { Etag, HttpPlatform, HttpRouter, HttpServerResponse } from "effect/http"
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
    yield* withHeaders(raw["server.event"]["event.subscribe"]({ query: {} }), headers).pipe(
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
  (environmentId: Environment.Id) =>
  (e: Item): e is Of<"server.connected"> =>
    isConnected(e) && e.environmentId === environmentId

const decodeItem = Schema.decodeUnknownSync(EventStream.Item)

const item = <T extends Item["type"]>(environmentId: Environment.Id, type: T, data: Of<T>["data"]): Item =>
  decodeItem({ environmentId, eventId: "evt_00000000000aRelayed0000000", createdAt: 1000, type, data })

const remoteSession = (environmentId: Environment.Id, sessionId: string, projectId: string, name: string) => ({
  environmentId,
  sessionId: Session.Id.make(sessionId),
  projectId: Project.Id.make(projectId),
  parentSessionId: null,
  title: name,
  agent: "general",
  harness: "pi",
  provider: null,
  model: null,
  runtime: "herdr",
  directory: `/remote/${name}`,
  terminal: { runtime: "herdr", target: { id: `r/${name}` } },
  to: [],
  task: null,
  execution: null,
  state: "idle" as const,
  createdAt: 1000,
  activeAt: 1000,
})

const FakeRemoteApi = HttpApi.make("fake-remote").add(ServerGroup).add(RemoteGroup).add(EventGroup).add(HarnessGroup)

const remoteConnected = (id: Environment.Id) => item(id, "server.connected", { stream: "remote" })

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
  readonly subscribe?: (id: Environment.Id) => Stream.Stream<Item, EventDeliveryFailed>
  readonly harness?: (name: string) => HttpServerResponse.HttpServerResponse
}) =>
  Effect.gen(function* () {
    const dir = yield* tempDirectory("vibest-fake-remote-")
    const socket = `${dir}/remote.sock`
    const remoteId = Environment.Id.make(options.id ?? randomId())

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
        .handle("experimental.server.concurrency", () => Effect.die("unused"))
        .handle("experimental.server.requests", () => Effect.die("unused")),
    )

    const remoteHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.remote", (handlers) =>
      handlers
        .handle("remote.hello", () =>
          Effect.succeed({ environmentId: remoteId, name: "legacy-box", version: options.version, runtimes: [] }),
        )
        .handle("remote.outbox", () => Effect.succeed(Stream.never))
        .handle("remote.ack", () => Effect.void)
        .handle("remote.run", () => Effect.die("unused"))
        .handle("remote.link", () => Effect.die("unused"))
        .handle("remote.unlink", () => Effect.die("unused")),
    )

    const eventHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.event", (handlers) =>
      handlers.handle("event.subscribe", () =>
        Effect.succeed(options.subscribe ? options.subscribe(remoteId) : Stream.never),
      ),
    )

    const harnessHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.harness", (handlers) =>
      handlers
        .handle("harness.list", () => Effect.die("unused"))
        .handle("harness.get", ({ params }) =>
          options.harness === undefined ? Effect.die("unused") : Effect.succeed(options.harness(params.harness)),
        )
        .handle("harness.models", () => Effect.die("unused"))
        .handle("experimental.harness.setup", () => Effect.die("unused"))
        .handle("experimental.harness.install", () => Effect.die("unused")),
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

describe("the event stream with remote environments", () => {
  it.effect(
    "a connected environment's events follow the local server.connected with the source UUID; a peer's subscription stays local",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* makeStack(net)
        assert.deepStrictEqual((yield* a.cli(a.raw["server.project"]["project.list"]({ query: {} }))).data, [])
        assert.deepStrictEqual(yield* a.cli(a.raw["server.environment"]["environment.list"]({})), {
          environmentId: a.id,
          data: [],
          cursor: {},
        })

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
              { runtime: "herdr", target: { id: "b/p1" } },
              { agent: "coordinator", projectDirectory: bRepo },
            ),
          ),
        )

        yield* a.cli(
          a.raw["server.environment"]["environment.add"]({
            payload: { name: machineName("box2"), target: ssh("b-host") },
          }),
        )
        yield* b.cli(
          b.raw["server.environment"]["environment.add"]({
            payload: { name: machineName("box1"), target: ssh("a-host") },
          }),
        )
        yield* until(
          a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
          (rows) => rows.some((row) => row.name === "box2" && row.status === "connected"),
        )

        const peer = yield* eventStream(a.raw, peerHeaders(b.id))
        const peerConnected = yield* peer.next(isConnected)
        assert.strictEqual(peerConnected.environmentId, a.id)
        assert.deepStrictEqual(Object.keys(peerConnected.data), ["stream"])

        const cli = yield* eventStream(a.raw, cliHeaders())
        const connected = [yield* cli.next(isConnected), yield* cli.next(isConnected)]
        assert.sameMembers(
          connected.map((event) => event.environmentId),
          [a.id, b.id],
        )

        for (const event of connected) assert.deepStrictEqual(Object.keys(event.data), ["stream"])

        yield* b.run(Effect.flatMap(Bus.Service, (bus) => bus.publish(SessionChanged, { sessionId: bEntry.sessionId })))

        const entryRow = yield* cli.next(
          (e): e is Of<"session.updated"> =>
            e.type === "session.updated" && e.environmentId === b.id && e.data.session.sessionId === bEntry.sessionId,
        )

        assert.strictEqual(entryRow.data.session.projectId, bProject)
        assert.strictEqual(entryRow.data.session.environmentId, b.id)

        const bSub = newSessionId()
        yield* b.run(
          Effect.flatMap(SessionStore.Service, (sessionStore) =>
            sessionStore.insertSession(
              {
                id: Session.Id.make(bSub),
                agent: "general",
                harnessId: "pi",
                harnessSessionId: null,
                name: bSub,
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
            e.environmentId === b.id &&
            e.data.session.sessionId === bSub &&
            e.data.session.environmentId === b.id,
        )

        assert.strictEqual(added.data.session.projectId, bProject)
        assert.strictEqual(added.data.session.title, bSub)

        const aStarted = newSessionId()
        const aChild = newSessionId()

        const insert = (id: string, options: Parameters<SessionStore.Interface["insertSession"]>[2]) =>
          b.run(
            Effect.flatMap(SessionStore.Service, (sessionStore) =>
              sessionStore.insertSession(
                {
                  id: Session.Id.make(id),
                  agent: "general",
                  harnessId: "pi",
                  harnessSessionId: null,
                  name: id,
                  runtime: "herdr",
                  terminal: { id: `b/${id}` },
                  status: "idle",
                  startedAt: 1000,
                  createdAt: 1000,
                  lastActiveAt: 1000,
                  executionState: "none",
                  executionPromptedAt: 1000,
                  provider: null,
                  model: null,
                  exitedAt: null,
                },
                bProject,
                { cwd: bRepo, ...options },
              ),
            ),
          )

        yield* insert(aStarted, { origin: { environmentId: a.id, projectId: "prj_000000000001AStartedThere0" } })
        yield* insert(aChild, { parentSessionId: Session.Id.make(aStarted) })

        const forwarded = yield* withHeaders(
          a.raw["server.session"]["session.list"]({ query: { allProjects: true }, headers: {} }),
          { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id, [PROTOCOL_HEADER]: String(PROTOCOL) },
        )

        assert.deepStrictEqual(
          forwarded.data.map((session) => session.sessionId).sort(),
          [bEntry.sessionId, bSub, aStarted, aChild].sort(),
        )
        assert.isTrue(forwarded.data.every((session) => session.environmentId === b.id))
        assert.strictEqual(forwarded.data.find((session) => session.sessionId === bSub)?.title, bSub)

        const statuses = yield* withHeaders(a.raw["server.session"]["session.status"]({ headers: {} }), {
          ...cliHeaders(),
          [ENVIRONMENT_ID_HEADER]: b.id,
          [PROTOCOL_HEADER]: String(PROTOCOL),
        })

        assert.deepStrictEqual(Object.keys(statuses).sort(), forwarded.data.map((session) => session.sessionId).sort())
        assert.isTrue(
          Object.entries(statuses).every(([id, status]) => status.sessionId === id && status.environmentId === b.id),
        )

        yield* b.cli(b.raw["server.session"]["session.archive"]({ params: { sessionId: bSub }, payload: {} }))

        const archived = yield* cli.next(
          (e): e is Of<"session.archived"> =>
            e.type === "session.archived" && e.environmentId === b.id && e.data.sessionId === bSub,
        )

        assert.strictEqual(archived.durable.aggregateId, bSub)

        const aRepo = yield* a.run(makeRepository)
        const aProject = yield* a.run(projectOf(aRepo))
        const memoryDir = `${a.layout.project(aProject)}/memory`
        yield* a.run(
          Effect.flatMap(FileSystem.FileSystem, (fs) =>
            Effect.gen(function* () {
              yield* fs.makeDirectory(memoryDir, { recursive: true })
              yield* fs.writeFileString(`${memoryDir}/note.md`, "scoped-hit-marker for project search\n")
            }),
          ),
        )

        const searched = yield* withHeaders(
          a.raw["server.project"]["project.search"]({
            headers: {},
            query: { query: "scoped-hit-marker" },
          }),
          cliHeaders(aProject),
        )

        assert.isTrue(searched.data.some((hit) => hit.includes("scoped-hit-marker")))

        yield* a.cli(a.raw["server.environment"]["environment.remove"]({ params: { environmentId: b.id } }))

        const removed = yield* cli.next(
          (e): e is Of<"environment.removed"> => e.type === "environment.removed" && e.data.environmentId === b.id,
        )

        assert.strictEqual(removed.environmentId, a.id)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("forwarding preserves the exact bytes of undeclared, non-JSON and empty responses", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* makeStack(net)
      const escaped = new TextEncoder().encode('  { "text" : "\\u0061" }\n')

      const replies = [
        { status: 418, contentType: "application/json", bytes: escaped },
        { status: 200, contentType: "text/plain", bytes: escaped },
        { status: 200, contentType: "application/octet-stream", bytes: new Uint8Array([0, 128, 255]) },
        { status: 200, contentType: "application/json", bytes: new Uint8Array([34, 255, 34]) },
        { status: 200, contentType: "application/json", bytes: new Uint8Array() },
      ]

      const remote = yield* fakeRemoteSocket({
        generation: GENERATION,
        version: "0.0.2-dev",
        events: true,
        harness: (index) => {
          const { status, contentType, bytes } = replies[Number(index)]!

          return HttpServerResponse.uint8Array(bytes, { status, contentType })
        },
      })

      net.route("b-host", remote.socket)
      yield* a.cli(
        a.raw["server.environment"]["environment.add"]({ payload: { name: machineName("mb"), target: ssh("b-host") } }),
      )

      for (const [index, expected] of replies.entries()) {
        const response = yield* withHeaders(
          a.raw["server.harness"]["harness.get"]({ params: { harness: String(index) }, responseMode: "response-only" }),
          { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: remote.remoteId },
        )

        assert.strictEqual(response.status, expected.status)
        assert.deepStrictEqual(new Uint8Array(yield* response.arrayBuffer), expected.bytes)
      }
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("a connected environment whose stream never answers does not hold back the local server.connected", () =>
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
      yield* a.cli(
        a.raw["server.environment"]["environment.add"]({
          payload: { name: machineName("hung-box"), target: ssh("hung-host") },
        }),
      )

      const events = yield* eventStream(a.raw, cliHeaders())
      const connected = yield* events.next(isConnected)
      yield* Deferred.await(asked)

      assert.strictEqual(connected.environmentId, a.id)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect("an offline environment never holds back the local server.connected", () =>
    Effect.gen(function* () {
      const net = new Net()
      const a = yield* makeStack(net)
      const remote = yield* fakeRemoteSocket({ generation: GENERATION, version: "0.0.2-dev", events: true })
      net.route("offline-host", remote.socket)
      yield* a.cli(
        a.raw["server.environment"]["environment.add"]({
          payload: { name: machineName("offline-box"), target: ssh("offline-host") },
        }),
      )

      net.fail("offline-host", 255, "ssh: connect to host offline-host port 22: Connection refused")
      yield* net.cutAll("offline-host")
      yield* until(
        a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
        (rows) => rows[0]?.status === "unreachable",
      )

      const startedAt = Date.now()
      const events = yield* eventStream(a.raw, cliHeaders())
      const connected = yield* events.next(isConnected)
      const elapsedMs = Date.now() - startedAt

      assert.isBelow(elapsedMs, 2_000)
      assert.strictEqual(connected.environmentId, a.id)
    }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "an incompatible environment (no event.subscribe, then no generation) is listed as needs_upgrade with the advice",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* makeStack(net)
        const oldRemote = yield* fakeRemoteSocket({ generation: GENERATION, version: "0.0.0-alpha", events: false })

        net.route("old-host", oldRemote.socket)
        yield* a.cli(
          a.raw["server.environment"]["environment.add"]({
            payload: { name: machineName("old-box"), target: ssh("old-host") },
          }),
        )

        const events = yield* eventStream(a.raw, cliHeaders())
        yield* events.next(connectedFrom(a.id))

        const listed = yield* until(
          a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
          (rows) => rows[0]?.status === "needs_upgrade",
        )

        assert.include(
          listed[0]!.why ?? "",
          `which has no event.subscribe; run vibest environment upgrade ${oldRemote.remoteId}`,
        )

        const mismatchRemote = yield* fakeRemoteSocket({ version: "0.0.0-mismatch" })
        net.route("old-host", mismatchRemote.socket)
        yield* net.cutAll("old-host")
        yield* untilVirtual(
          a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
          (rows) => rows[0]?.status === "needs_upgrade",
        )

        const mismatched = yield* events.next(
          (e): e is Of<"environment.updated"> =>
            e.type === "environment.updated" &&
            e.data.environment.name === "old-box" &&
            e.data.environment.status === "needs_upgrade" &&
            (e.data.environment.why ?? "").includes("generation none"),
        )

        assert.include(mismatched.data.environment.why ?? "", `this environment ${GENERATION}`)

        const gen31 = yield* fakeRemoteSocket({ generation: 31, version: "0.0.2-gen31", events: true })
        net.route("old-host", gen31.socket)
        yield* net.cutAll("old-host")
        yield* untilVirtual(
          a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
          (rows) => rows[0]?.status === "needs_upgrade" && (rows[0]?.why ?? "").includes("generation 31"),
        )

        const refused31 = yield* events.next(
          (e): e is Of<"environment.updated"> =>
            e.type === "environment.updated" &&
            e.data.environment.name === "old-box" &&
            e.data.environment.status === "needs_upgrade" &&
            (e.data.environment.why ?? "").includes("generation 31"),
        )

        assert.include(refused31.data.environment.why ?? "", `this environment ${GENERATION}`)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "an environment's stream that fails is subscribed again, and its new server.connected comes before its later rows",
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
          subscribe: (id) => {
            attempts++

            return attempts === 1
              ? Stream.concat(
                  Stream.make(
                    remoteConnected(id),
                    item(id, "session.updated", { session: remoteSession(id, s1, p1, "sess-1") }),
                  ),
                  Stream.fail(new EventDeliveryFailed({ reason: "lagged", message: "simulated lag on remote" })),
                )
              : Stream.concat(
                  Stream.make(
                    remoteConnected(id),
                    item(id, "session.updated", { session: remoteSession(id, s2, p2, "sess-2") }),
                  ),
                  Stream.never,
                )
          },
        })

        const seen: Array<Item> = []
        yield* a.cli(a.raw["server.event"]["event.subscribe"]({ query: {} })).pipe(
          Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
          Effect.forkScoped,
        )

        const shown = Effect.sync(() =>
          seen.flatMap((e) =>
            e.environmentId !== remote.remoteId
              ? []
              : e.type === "server.connected"
                ? ["connected"]
                : e.type === "session.updated"
                  ? [e.data.session.sessionId]
                  : [],
          ),
        )

        net.route("laggy-host", remote.socket)
        yield* a.cli(
          a.raw["server.environment"]["environment.add"]({
            payload: { name: machineName("laggy-box"), target: ssh("laggy-host") },
          }),
        )
        yield* untilVirtual(shown, (rows) => rows.length === 4)
        assert.deepStrictEqual(yield* shown, ["connected", s1, "connected", s2])
        assert.isAtLeast(attempts, 2)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )

  it.effect(
    "an environment's harness rows arrive as harness.updated tagged with its owner UUID, after its server.connected each time it connects",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* makeStack(net)
        let subscribes = 0

        const remote = yield* fakeRemoteSocket({
          generation: GENERATION,
          version: "0.0.2-dev",
          events: true,
          subscribe: (id) => {
            subscribes++
            const rows = subscribes === 1 ? [remoteHarness(1), remoteHarness(100)] : [remoteHarness(2)]

            return Stream.concat(
              Stream.make(remoteConnected(id), ...rows.map((harness) => item(id, "harness.updated", { harness }))),
              Stream.never,
            )
          },
        })

        const seen: Array<Item> = []
        yield* a.cli(a.raw["server.event"]["event.subscribe"]({ query: {} })).pipe(
          Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
          Effect.forkScoped,
        )

        const harnessRows = Effect.sync(() =>
          seen
            .flatMap((e) =>
              e.environmentId === remote.remoteId && e.type === "harness.updated" ? [e.data.harness] : [],
            )
            .flatMap((h) => (h.listing.type === "listed" ? [`${h.harnessId} ${h.listing.listedAt}`] : [])),
        )

        const environmentState = (state: string) =>
          Effect.sync(() =>
            seen.some(
              (e) =>
                e.type === "environment.updated" &&
                e.data.environment.name === "hb" &&
                e.data.environment.status === state,
            ),
          )

        net.route("hb-host", remote.socket)
        yield* a.cli(
          a.raw["server.environment"]["environment.add"]({
            payload: { name: machineName("hb"), target: ssh("hb-host") },
          }),
        )
        yield* untilVirtual(harnessRows, (rows) => rows.length === 2)
        assert.deepStrictEqual(yield* harnessRows, ["pi 1", "pi 100"])

        net.fail("hb-host", 255, "ssh: connect to host hb-host port 22: Connection refused")
        yield* net.cutAll("hb-host")
        yield* untilVirtual(environmentState("unreachable"), (ok) => ok)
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

        const bRemoteId = newSessionId()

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
                  locate: (_peer, sessions) => {
                    if (mirrorName === undefined) return Effect.succeed({ missing: true, terminals: new Map() })
                    const target = sessions.get(bRemoteId)

                    return Effect.succeed({
                      missing: false,
                      as: mirrorName,
                      terminals: new Map(
                        target === undefined ? [] : [[bRemoteId, { address: `${mirrorName}/${target["address"]}` }]],
                      ),
                    })
                  },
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
                id: Session.Id.make(aSecondaryId),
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

        yield* b.run(
          Effect.flatMap(SessionStore.Service, (sessionStore) =>
            sessionStore.insertSession(
              {
                id: Session.Id.make(bRemoteId),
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
              { cwd: bRepo, origin: { environmentId: a.id, projectId: aProject, sessionId: aEntry.sessionId } },
            ),
          ),
        )

        yield* a.cli(
          a.raw["server.environment"]["environment.add"]({
            payload: { name: machineName("mac-mini"), target: ssh("b-host") },
          }),
        )

        const events = yield* eventStream(a.raw, cliHeaders())
        yield* events.next(connectedFrom(a.id))
        yield* events.next(connectedFrom(b.id))
        const direct = yield* eventStream(a.raw, { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id })
        yield* direct.next(connectedFrom(b.id))

        const touch = (stack: typeof a, sessionId: string) =>
          stack.run(Effect.flatMap(Bus.Service, (bus) => bus.publish(SessionChanged, { sessionId })))

        const row = (sessionId: string, source = events) =>
          source.next(
            (e): e is Of<"session.updated"> =>
              e.type === "session.updated" &&
              e.data.session.sessionId === sessionId &&
              e.data.session.terminal !== null,
          )

        yield* touch(a, aEntry.sessionId)
        const localRow = yield* row(aEntry.sessionId)
        yield* touch(a, aSecondaryId)
        const secondaryRow = yield* row(aSecondaryId)
        yield* touch(b, bRemoteId)
        const remoteRow = yield* row(bRemoteId)
        const directRow = yield* row(bRemoteId, direct)

        for (const event of [localRow, secondaryRow]) {
          assert.strictEqual(event.environmentId, a.id)
          assert.strictEqual(event.data.session.environmentId, a.id)
        }

        for (const event of [remoteRow, directRow]) {
          assert.strictEqual(event.environmentId, b.id)
          assert.strictEqual(event.data.session.environmentId, b.id)
        }

        const sessions = [localRow, secondaryRow, remoteRow].map((e) => e.data.session)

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
          a.raw["server.session"]["session.get"]({ params: { sessionId: bRemoteId } }),
          { ...cliHeaders(aProject), [ENVIRONMENT_ID_HEADER]: b.id },
        )

        const expectedLocal = { runtime: "hc", target: { address: "t1pk" } }
        const expectedSecondary = { runtime: "hc", target: { address: "t2", socket: "/other.sock" } }
        const expectedRemote = { runtime: "hc", target: { address: "mac-mini/t9pk" } }

        assert.deepStrictEqual(sessions.find((s) => s.sessionId === aEntry.sessionId)?.terminal, expectedLocal)
        assert.deepStrictEqual(listed.data.find((s) => s.sessionId === aEntry.sessionId)?.terminal, expectedLocal)
        assert.deepStrictEqual(gotLocal?.session.terminal, expectedLocal)

        assert.deepStrictEqual(sessions.find((s) => s.sessionId === aSecondaryId)?.terminal, expectedSecondary)
        assert.deepStrictEqual(listed.data.find((s) => s.sessionId === aSecondaryId)?.terminal, expectedSecondary)
        assert.deepStrictEqual(gotSecondary?.session.terminal, expectedSecondary)

        assert.deepStrictEqual(sessions.find((s) => s.sessionId === bRemoteId)?.terminal, expectedRemote)
        assert.deepStrictEqual(
          listed.data.find((s) => s.sessionId === bRemoteId && s.environmentId === b.id)?.terminal,
          expectedRemote,
        )
        assert.deepStrictEqual(gotRemote?.session.terminal, expectedRemote)
        assert.deepStrictEqual(directRow.data.session.terminal, expectedRemote)
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
