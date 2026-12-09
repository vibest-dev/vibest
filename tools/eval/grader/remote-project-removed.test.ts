import { assert, describe, it } from "@effect/vitest"
import { cliHeaders, connect } from "@vibest/client/client"
import { SocketConnector } from "@vibest/client/socket-connector"
import { withHeaders } from "@vibest/client/unix-http"
import { Identity } from "@vibest/core/identity"
import { Plugin } from "@vibest/plugin/effect"
import { WatchLagged } from "@vibest/protocol/errors"
import { RemoteGroup } from "@vibest/protocol/groups/remote"
import { ServerGroup } from "@vibest/protocol/groups/server"
import { WatchGroup } from "@vibest/protocol/groups/watch"
import { AdmissionMiddleware, Caller, CallerMiddleware, ProtocolMiddleware } from "@vibest/protocol/middleware"
import type { WatchEvent } from "@vibest/protocol/schemas"
import { randomId } from "@vibest/schema/id"
import { Layout } from "@vibest/schema/layout"
import { PROTOCOL } from "@vibest/schema/version"
import { CallerGuardsLive } from "@vibest/server/gates"
import * as Listing from "@vibest/server/listing"
import { newSessionId, tempDirectory, until, untilVirtual } from "@vibest/testkit/fakes"
import { Net, served } from "@vibest/testkit/machines-fakes"
import * as Platform from "@vibest/testkit/platform"
import { Effect, Layer, Predicate, Stream } from "effect"
import { Etag, HttpPlatform, HttpRouter } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"

const makeStack = (net: Net, plugins: ReadonlyArray<Plugin.Plugin> = []) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(served({ transport: net.transport(), plugins }))
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.provideContext(effect, context)
    const layout = yield* run(Layout)
    const raw = yield* connect(layout.socket)
    const cli = <A, E>(effect: Effect.Effect<A, E>) => withHeaders(effect, cliHeaders(layout.home))

    return { context, run, layout, raw, cli, id: (yield* run(Identity.Service)).id }
  })

const remoteSession = (id: string, projectId: string, name: string) => ({
  id,
  name,
  agent: "general",
  issues: [],
  state: "idle" as const,
  harness: "pi",
  provider: null,
  model: null,
  status: "idle" as const,
  startedAt: 1000,
  exitedAt: null,
  executionState: "completed" as const,
  projectId,
  runtime: "herdr",
  terminal: { runtime: "herdr", target: { id: `r/${name}` } },
  worktree: `/remote/${name}`,
  repositoryRoot: `/remote/${name}`,
  git: null,
  createdAt: 1000,
  lastActive: 1000,
  task: null,
  latest: null,
  parentId: null,
  finished: null,
  to: [],
})

const remoteProject = (id: string) => ({
  id,
  directory: `/remote/${id}`,
  activity: "idle" as const,
  repositories: [],
  openAttentionCount: 0,
})

const FakeRemoteApi = HttpApi.make("fake-remote").add(ServerGroup).add(RemoteGroup).add(WatchGroup)

const fakeRemoteSocket = (options: {
  readonly protocol: number
  readonly version: string
  readonly remoteWatch?: boolean
  readonly id?: string
  readonly watch?: () => Stream.Stream<WatchEvent, WatchLagged>
}) =>
  Effect.gen(function* () {
    const dir = yield* tempDirectory("vibest-fake-remote-")
    const socket = `${dir}/remote.sock`
    const remoteId = options.id ?? randomId()

    const serverHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.server", (handlers) =>
      handlers
        .handle("daemon.ping", () =>
          Effect.succeed({
            version: options.version,
            protocol: options.protocol,
            capabilities: { ...(options.remoteWatch === true && { remoteWatch: true }) },
          }),
        )
        .handle("daemon.stop", () => Effect.die("unused"))
        .handle("server.concurrency", () => Effect.die("unused"))
        .handle("server.requests", () => Effect.die("unused")),
    )

    const remoteHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.remote", (handlers) =>
      handlers
        .handle("remote.hello", () =>
          Effect.succeed({ id: remoteId, name: "legacy-box", version: options.version, runtimes: [] }),
        )
        .handle("remote.outbox", () => Effect.succeed(Stream.never))
        .handle("remote.ack", () => Effect.void)
        .handle("remote.sessionSync", () => Effect.die("unused"))
        .handle("remote.sessionReconcile", () => Effect.void)
        .handle("remote.link", () => Effect.die("unused"))
        .handle("remote.unlink", () => Effect.die("unused")),
    )

    const watchHandlers = HttpApiBuilder.group(FakeRemoteApi, "server.watch", (handlers) =>
      handlers.handle("watch.subscribe", () => Effect.succeed(options.watch ? options.watch() : Stream.never)),
    )

    const noopMiddleware = Layer.mergeAll(
      Layer.succeed(AdmissionMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(ProtocolMiddleware, (httpEffect) => httpEffect),
      Layer.succeed(CallerMiddleware, (httpEffect) =>
        Effect.provideService(httpEffect, Caller, { _tag: "Cli" as const, repositoryRoot: dir }),
      ),
    )

    const apiLayer = HttpApiBuilder.layer(FakeRemoteApi).pipe(
      Layer.provide(Layer.mergeAll(serverHandlers, remoteHandlers, watchHandlers)),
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

describe("remote projects leave the client when the machine is gone", () => {
  it.effect(
    "ProjectRemoved follows SessionEnded for every mirrored project of a remote that reconnects without it, is lost, or is removed",
    () =>
      Effect.gen(function* () {
        const net = new Net()
        const a = yield* makeStack(net)
        const p1 = "prj_000000000011RemoteProject1"
        const p2 = "prj_000000000012RemoteProject2"
        const p3 = "prj_000000000013RemoteProject3"
        const s1 = newSessionId()
        const s2 = newSessionId()
        const s3 = newSessionId()
        let watchAttempts = 0

        const flaky = yield* fakeRemoteSocket({
          protocol: PROTOCOL,
          version: "0.0.2-dev",
          remoteWatch: true,
          watch: () => {
            watchAttempts++

            return watchAttempts === 1
              ? Stream.concat(
                  Stream.make(
                    Listing.WatchEvents.Snapshot({
                      projects: [remoteProject(p1), remoteProject(p2)],
                      sessions: [remoteSession(s1, p1, "sess-1")],
                      machines: [],
                    }),
                  ),
                  Stream.fail(new WatchLagged({ message: "simulated lag on remote" })),
                )
              : Stream.concat(
                  Stream.make(
                    Listing.WatchEvents.Snapshot({
                      projects: [remoteProject(p2)],
                      sessions: [remoteSession(s2, p2, "sess-2")],
                      machines: [],
                    }),
                  ),
                  Stream.never,
                )
          },
        })

        const gone = yield* fakeRemoteSocket({
          protocol: PROTOCOL,
          version: "0.0.2-dev",
          remoteWatch: true,
          watch: () =>
            Stream.concat(
              Stream.make(
                Listing.WatchEvents.Snapshot({
                  projects: [remoteProject(p3)],
                  sessions: [remoteSession(s3, p3, "sess-3")],
                  machines: [],
                }),
              ),
              Stream.never,
            ),
        })

        net.route("flaky-host", flaky.socket)
        net.route("gone-host", gone.socket)

        const seen: Array<WatchEvent> = []
        yield* a.cli(a.raw["server.watch"]["watch.subscribe"]({})).pipe(
          Effect.flatMap((stream) => stream.pipe(Stream.runForEach((event) => Effect.sync(() => seen.push(event))))),
          Effect.forkScoped,
        )

        const removals = (machine: string) =>
          Effect.sync(() =>
            seen.flatMap((e) =>
              (Predicate.isTagged(e, "SessionEnded") || Predicate.isTagged(e, "ProjectRemoved")) &&
              e.machine === machine
                ? [`${e._tag} ${e.id}`]
                : Predicate.isTagged(e, "MachineRemoved") && e.name === machine
                  ? ["MachineRemoved"]
                  : [],
            ),
          )

        const sessionSeen = (id: string) =>
          Effect.sync(() => seen.some((e) => Predicate.isTagged(e, "Session") && e.session.id === id))

        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "flaky-box", target: "flaky-host" } }))
        yield* untilVirtual(sessionSeen(s2), (ok) => ok)
        assert.deepStrictEqual(yield* removals("flaky-box"), [`SessionEnded ${s1}`, `ProjectRemoved ${p1}`])

        net.fail("flaky-host", 255, "ssh: connect to host flaky-host port 22: Connection refused")
        yield* net.cutAll("flaky-host")
        yield* untilVirtual(removals("flaky-box"), (r) => r.length === 4)
        assert.deepStrictEqual(yield* removals("flaky-box"), [
          `SessionEnded ${s1}`,
          `ProjectRemoved ${p1}`,
          `SessionEnded ${s2}`,
          `ProjectRemoved ${p2}`,
        ])

        yield* a.cli(a.raw["server.machine"]["machine.add"]({ payload: { name: "gone-box", target: "gone-host" } }))
        yield* untilVirtual(sessionSeen(s3), (ok) => ok)
        yield* a.cli(a.raw["server.machine"]["machine.remove"]({ params: { name: "gone-box" } }))
        yield* untilVirtual(removals("gone-box"), (r) => r.includes("MachineRemoved"))
        assert.deepStrictEqual(yield* removals("gone-box"), [
          `SessionEnded ${s3}`,
          `ProjectRemoved ${p3}`,
          "MachineRemoved",
        ])
      }).pipe(Effect.scoped, Effect.provide(Platform.services)),
  )
})
