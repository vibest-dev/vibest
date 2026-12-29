import fs from "node:fs/promises"
import http from "node:http"
import os from "node:os"

import { assert, describe, it } from "@effect/vitest"
import { machineName, Net, ssh } from "@vibest/cli/fakes/machines-fakes"
import { services } from "@vibest/cli/vibestd/platform.bun"
import { cliHeaders, connect } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { Bus, SessionChanged } from "@vibest/core/bus"
import { projectOf } from "@vibest/core/fakes/directory"
import { newSessionId } from "@vibest/core/fakes/ids"
import { joinVirtual, until, untilVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { onlineEvents } from "@vibest/core/fakes/runtime"
import { SessionStore } from "@vibest/core/session/store"
import { Plugin } from "@vibest/plugin/builtin"
import { EventDeliveryFailed } from "@vibest/protocol/errors"
import { GENERATION, peerHeaders, sessionHeaders } from "@vibest/protocol/protocol"
import { Environment } from "@vibest/schema/environment"
import { EventStream } from "@vibest/schema/event-stream"
import { ENVIRONMENT_ID_HEADER, PROTOCOL_HEADER } from "@vibest/schema/headers"
import { Project } from "@vibest/schema/project"
import type { HarnessInfo } from "@vibest/schema/session"
import { Session } from "@vibest/schema/session"
import { PROTOCOL } from "@vibest/schema/version"
import { Deferred, Effect, FileSystem, Queue, Schema, Stream } from "effect"
import { HttpServerResponse } from "effect/http"

import { fakeRemoteSocket, makeStack } from "./remote-fixture.ts"

type Item = EventStream.Item

type Of<T extends Item["type"]> = Extract<Item, { type: T }>

const eventStream = (
  raw: Effect.Success<ReturnType<typeof connect>>,
  headers: Readonly<Record<string, string>>,
  sessionId?: Session.Id,
) =>
  Effect.gen(function* () {
    const events = yield* Queue.unbounded<Item>()
    const seen: Array<Item> = []
    yield* withHeaders(raw["server.event"]["event.subscribe"]({ query: { sessionId } }), headers).pipe(
      Effect.flatMap((stream) =>
        stream.pipe(
          Stream.runForEach((event) => {
            seen.push(event)

            return Queue.offer(events, event)
          }),
        ),
      ),
      Effect.forkScoped,
    )

    const next = <A extends Item>(match: (event: Item) => event is A) =>
      Effect.gen(function* () {
        for (;;) {
          const event = yield* Queue.take(events)

          if (match(event)) return event
        }
      }).pipe(Effect.timeout("10 seconds"), Effect.orDie)

    const written = () =>
      seen.flatMap(({ environmentId, type, data }) =>
        type.startsWith("session.text.") ? [{ environmentId, type, data }] : [],
      )

    return { next, written }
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
  state: "open" as const,
  createdAt: 1000,
  activeAt: 1000,
})

const remoteConnected = (id: Environment.Id) => item(id, "server.connected", { stream: "remote" })

const remoteHarness = (listedAt: number): HarnessInfo => ({
  harnessId: "pi",
  binary: "pi",
  status: { type: "available" },
  listing: { type: "listed", listedAt },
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
          name: "test-host",
          guests: [],
          devices: [],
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
              { agent: "coordinator", directory: bRepo },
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

        yield* joinVirtual(
          b.cli(b.raw["server.session"]["session.archive"]({ params: { sessionId: bSub }, payload: {} })),
        )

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
      }).pipe(Effect.scoped, Effect.provide(services)),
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
    }).pipe(Effect.scoped, Effect.provide(services)),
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
    }).pipe(Effect.scoped, Effect.provide(services)),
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
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "one session's events are not asked of an environment that has no conversations, and its error says so",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* makeStack(net)

        const old = yield* fakeRemoteSocket({
          generation: GENERATION,
          version: "0.0.1",
          events: true,
          lacks: "experimental.session.message.list",
        })

        net.route("old-host", old.socket)

        const { environment } = yield* a.cli(
          a.raw["server.environment"]["environment.add"]({
            payload: { name: machineName("old-box"), target: ssh("old-host") },
          }),
        )

        const asked = (sessionId?: Session.Id) =>
          withHeaders(a.raw["server.event"]["event.subscribe"]({ query: { sessionId } }), {
            ...cliHeaders(),
            [ENVIRONMENT_ID_HEADER]: environment.environmentId,
          })

        yield* asked()
        const refused = yield* Effect.flip(asked(Session.Id.make(newSessionId())))
        assert.strictEqual(refused._tag, "EnvironmentIncompatible")
      }).pipe(Effect.scoped, Effect.provide(services)),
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

        assert.include(listed[0]!.why ?? "", "which has no event.subscribe; run vibest environment upgrade old-box")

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
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "an environment whose vibest is too old to answer server.ping is listed as needs_upgrade naming the upgrade",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* makeStack(net)
        const dir = yield* Effect.promise(() => fs.mkdtemp(`${os.tmpdir()}/vibest-ancient-`))
        const socket = `${dir}/remote.sock`

        const server = http.createServer((_req, res) => {
          res.statusCode = 404
          res.end("not found")
        })

        yield* Effect.acquireRelease(
          Effect.callback<void>((resume) => {
            server.listen(socket, () => resume(Effect.void))
          }),
          () => Effect.sync(() => server.close()),
        )
        const current = yield* fakeRemoteSocket({ generation: GENERATION, version: "0.0.2-dev", events: true })
        net.route("ancient-host", current.socket)
        yield* a.cli(
          a.raw["server.environment"]["environment.add"]({
            payload: { name: machineName("ancient-box"), target: ssh("ancient-host") },
          }),
        )

        net.route("ancient-host", socket)
        yield* net.cutAll("ancient-host")

        const listed = yield* untilVirtual(
          a.cli(a.raw["server.environment"]["environment.list"]({}).pipe(Effect.map((page) => page.data))),
          (rows) => rows[0]?.status === "needs_upgrade",
        )

        assert.include(
          listed[0]!.why ?? "",
          "ancient-box runs a vibest too old to answer server.ping; run vibest environment upgrade ancient-box",
        )
      }).pipe(Effect.scoped, Effect.provide(services)),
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
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "an environment's harness rows arrive as harness.updated tagged with its owner UUID, after its server.connected each time it connects; an event this release does not know is skipped",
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
              Stream.make<ReadonlyArray<unknown>>(
                remoteConnected(id),
                { ...remoteConnected(id), type: "harness.invented", data: { new: true } },
                ...rows.map((harness) => item(id, "harness.updated", { harness })),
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
      }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect(
    "Get, List, and the event stream all return identical hc addresses (bare default socket, secondary @socket, and remote machine/address), also when this computer sees a remote terminal only after its row came",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const unused = () => Effect.die(new Error("unused"))

        const bRemoteId = newSessionId()
        let isMirrored = false

        const fakeHcPlugin = (id: string, coreId: string, mirrorName?: string) =>
          Plugin.define({
            id: `fake-hc-${id}`,
            effect: (ctx) =>
              ctx.runtime.transform((editor) =>
                editor.add({
                  id: "hc",
                  open: unused,
                  send: unused,
                  read: unused,
                  process: unused,
                  close: unused,
                  events: onlineEvents,
                  link: () => Effect.succeed({ core: coreId }),
                  locate: (_peer, sessions) => {
                    if (mirrorName === undefined) return Effect.succeed({ missing: true, terminals: new Map() })
                    const target = isMirrored ? sessions.get(bRemoteId) : undefined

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
              { agent: "coordinator", directory: aRepo },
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
                executionState: "completed",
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
                executionState: "completed",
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

        const one = yield* eventStream(
          a.raw,
          { ...cliHeaders(), [ENVIRONMENT_ID_HEADER]: b.id },
          Session.Id.make(bRemoteId),
        )

        yield* one.next(connectedFrom(b.id))

        const write = (...texts: ReadonlyArray<string>) =>
          withHeaders(
            b.raw["server.hook"]["hook.live"]({
              params: { harness: "pi" },
              payload: { parts: texts.map((text) => ({ type: "text", text })) },
            }),
            sessionHeaders({ sessionId: bRemoteId }),
          )

        yield* write()
        yield* write("All")
        yield* one.next((e): e is Of<"session.text.delta"> => e.type === "session.text.delta")
        yield* write("All tests")
        yield* write()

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
        const unseen = { runtime: "hc", environmentId: b.id, target: { address: "t9pk" } }

        for (const source of [events, direct, one])
          assert.deepStrictEqual((yield* row(bRemoteId, source)).data.session.terminal, unseen)

        isMirrored = true
        yield* touch(b, bRemoteId)

        const seenRow = (source: typeof events) =>
          source.next(
            (e): e is Of<"session.updated"> =>
              e.type === "session.updated" &&
              e.data.session.sessionId === bRemoteId &&
              e.data.session.terminal !== null &&
              e.data.session.terminal.environmentId === undefined,
          )

        const remoteRow = yield* seenRow(events)
        const directRow = yield* seenRow(direct)
        const oneRow = yield* seenRow(one)

        const text = { sessionId: bRemoteId, ordinal: 0 }
        assert.deepStrictEqual(one.written(), [
          { environmentId: b.id, type: "session.text.started", data: text },
          { environmentId: b.id, type: "session.text.delta", data: { ...text, delta: "All" } },
          { environmentId: b.id, type: "session.text.delta", data: { ...text, delta: " tests" } },
          { environmentId: b.id, type: "session.text.ended", data: text },
        ])
        assert.isEmpty([...events.written(), ...direct.written()])

        for (const event of [localRow, secondaryRow]) {
          assert.strictEqual(event.environmentId, a.id)
          assert.strictEqual(event.data.session.environmentId, a.id)
        }

        for (const event of [remoteRow, directRow, oneRow]) {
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
      }).pipe(Effect.scoped, Effect.provide(services)),
  )
})
