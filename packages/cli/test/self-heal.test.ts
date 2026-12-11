import http from "node:http"
import type net from "node:net"
import path from "node:path"

import { assert, layer } from "@effect/vitest"
import { accepts, cliHeaders, connect, probe, protocolHeaders, readPing } from "@vibest/client/client"
import { withHeaders } from "@vibest/client/unix-http"
import { Bus } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { RemoteStore } from "@vibest/core/remote/store"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { sessionHeaders } from "@vibest/protocol/protocol"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { Layout } from "@vibest/schema/layout"
import { PROTOCOL } from "@vibest/schema/version"
import { pingOf, projectOf, runVibest, runVibestd, stopRecorded, tempDirectory } from "@vibest/testkit/fakes"
import { Effect, Exit, Fiber, Layer, Option, Predicate, Schedule, type Schema } from "effect"
import { TestClock } from "effect/testing"

import * as Platform from "#platform"

import { VERSION } from "../src/version.ts"

const fakeVibestd = (socket: string, ping: Schema.JsonObject, pauseAcceptedSocketUntil?: Promise<void>) =>
  Effect.acquireRelease(
    Effect.callback<{
      readonly server: http.Server
      readonly methods: Array<string>
      readonly sockets: Array<net.Socket>
      readonly pingReply: Promise<{ readonly code: string }> | undefined
    }>((resume) => {
      const methods: Array<string> = []
      const sockets: Array<net.Socket> = []
      let finishPing: (code: string) => void = () => {}

      const pingReply =
        pauseAcceptedSocketUntil === undefined
          ? undefined
          : new Promise<{ readonly code: string }>((resolve) => {
              finishPing = (code) => {
                finishPing = () => {}

                resolve({ code })
              }
            })

      const server = http.createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://vibest")

        if (req.method === "GET" && url.pathname === "/api/server/ping") {
          methods.push("Ping")
          const body = JSON.stringify(ping)

          const reply = () => {
            if (res.socket?.destroyed) {
              finishPing("EPIPE")

              return
            }

            res.writeHead(200, {
              "content-type": "application/json",
              "content-length": String(Buffer.byteLength(body)),
            })
            res.end(body)
          }

          if (pauseAcceptedSocketUntil === undefined) reply()
          else void pauseAcceptedSocketUntil.then(reply)

          return
        }

        res.writeHead(404).end()
      })

      server.on("connection", (sock) => {
        sockets.push(sock)
        sock.on("error", (err) => {
          const code = Predicate.hasProperty(err, "code") ? err.code : undefined

          if (code === "EPIPE") finishPing("EPIPE")
          else if (code !== "ECONNRESET") throw err
        })

        if (pauseAcceptedSocketUntil !== undefined) {
          sock.once("close", () => finishPing("EPIPE"))
        }
      })

      server.listen(socket, () => resume(Effect.succeed({ server, methods, sockets, pingReply })))
    }),
    ({ server, sockets }) =>
      Effect.sync(() => {
        for (const sock of sockets) sock.destroy()
        server.close()
      }),
  )

layer(Platform.services)("server stop and ping socket handling", (it) => {
  it.effect(
    "a planned Stop is accepted with a stopped session and a message queued for it before the stop: the CLI with no terminal is refused, every Stop is checked, then vibestd exits and the message stays on disk for the next one",
    () =>
      Effect.gen(function* () {
        const layout = yield* Layout.make(yield* tempDirectory("vibest-home-"))
        const seededProject = yield* tempDirectory("seeded-project-")

        const pending = yield* Effect.gen(function* () {
          const db = { session: yield* SessionStore.Service, inbox: yield* InboxStore.Service }
          yield* db.session.insertSession(
            {
              id: "b0050001-b005-4b00-8b00-b0050001b005",
              agent: "general",
              harnessId: "pi",
              harnessSessionId: null,
              runtime: RUNTIME,
              terminal: { id: "nowhere/p1" },
              name: "seeded",
              provider: null,
              model: null,
              status: "unknown",
              startedAt: 1,
              exitedAt: null,
              executionState: "succeeded",
              executionPromptedAt: 0,
              createdAt: 1,
              lastActiveAt: 1,
            },
            yield* projectOf(seededProject),
          )

          const queued = (yield* db.inbox.insertSend("b0050001-b005-4b00-8b00-b0050001b005", "queued"))!
          yield* db.session.stopProcess("b0050001-b005-4b00-8b00-b0050001b005", { type: "user" })

          return queued
        }).pipe(
          Effect.provide(
            Layer.mergeAll(ProjectStore.layer, SessionStore.layer, InboxStore.layer, RemoteStore.layer).pipe(
              Layer.provideMerge(Database.layer),
              Layer.provide(Projectors.layer),
              Layer.provide(Bus.layer),
              Layer.provide(SessionLive.layer),
              Layer.provide(Platform.sqlite(layout.database)),
            ),
          ),
        )

        const env = { HOME: layout.home, VIBEST_HOME: layout.home }
        const server = yield* Effect.forkScoped(runVibestd(layout.home, env))
        yield* Effect.gen(function* () {
          const old = yield* pingOf(layout.socket)

          const cli = yield* runVibest(layout.home, env, ["server", "restart"])
          assert.notStrictEqual(cli.code, 0)
          assert.include(cli.stderr, "needs a yes on a terminal, or --yes; nothing was stopped")

          const raw = yield* connect(layout.socket)

          const tag = <A, E extends { readonly _tag: string }>(e: Effect.Effect<A, E>) =>
            Effect.map(Effect.flip(e), (x) => x._tag)

          const stop = (instance: string, headers: Record<string, string>) =>
            withHeaders(raw["server.server"]["server.stop"]({ payload: { instance } }), headers)

          assert.strictEqual(yield* tag(stop("another", {})), "WrongInstance", "a call naming no session is the user's")
          assert.strictEqual(
            yield* tag(stop(old.instance!, sessionHeaders({ sessionId: "ses_05c0000005c0405c805c05c000" }))),
            "NoSuchSession",
          )
          assert.strictEqual(yield* tag(stop("another", cliHeaders())), "WrongInstance")
          assert.strictEqual(
            yield* tag(stop("another", { ...protocolHeaders(), "vibest-caller": "cli" })),
            "WrongInstance",
            "an older vibest stops this one with the caller of protocol 29",
          )
          assert.strictEqual((yield* pingOf(layout.socket)).instance, old.instance)

          assert.deepStrictEqual(yield* stop(old.instance!, cliHeaders()), { instance: old.instance! })
          assert.strictEqual((yield* Fiber.join(server).pipe(Effect.timeout("10 seconds"))).code, 0)
          assert.isFalse(yield* probe(layout.socket))

          const rows = yield* Effect.flatMap(InboxStore.Service, (inboxStore) =>
            inboxStore.pendingInbox("b0050001-b005-4b00-8b00-b0050001b005"),
          ).pipe(
            Effect.provide(
              Layer.mergeAll(ProjectStore.layer, SessionStore.layer, InboxStore.layer, RemoteStore.layer).pipe(
                Layer.provideMerge(Database.layer),
                Layer.provide(Projectors.layer),
                Layer.provide(Bus.layer),
                Layer.provide(SessionLive.layer),
                Layer.provide(Platform.sqlite(layout.database)),
              ),
            ),
          )

          assert.deepStrictEqual(rows, [pending])
        }).pipe(Effect.ensuring(Effect.ignore(stopRecorded(layout.serverInfo))), TestClock.withLive, Effect.scoped)
      }).pipe(Effect.scoped),
    60_000,
  )

  it.effect(
    "a Ping left unread until readPing times out is the client closing, and the late reply is not an uncaught EPIPE",
    () =>
      Effect.gen(function* () {
        let release = () => {}

        const pauseAcceptedSocketUntil = new Promise<void>((resolve) => {
          release = resolve
        })

        const dir = yield* tempDirectory("vibest-sock-")
        const socket = path.join(dir, "vibest.sock")

        const server = yield* fakeVibestd(
          socket,
          { version: VERSION, protocol: PROTOCOL, runtimeSessions: [], runtimes: [] },
          pauseAcceptedSocketUntil,
        )

        assert.isTrue(Option.isNone(yield* readPing(socket)))
        assert.isDefined(server.pingReply)
        release()
        const reply = yield* Effect.promise(() => server.pingReply!)
        assert.strictEqual(reply.code, "EPIPE")
        assert.ok(server.methods.includes("Ping"))
      }).pipe(Effect.scoped, Effect.timeout("10 seconds"), TestClock.withLive),
    15_000,
  )

  it.effect(
    "a Ping that a stopping vibestd interrupts is no answer, not an interrupt of the caller (vibest server restart polls Ping while the old vibestd stops)",
    () =>
      Effect.gen(function* () {
        const socket = path.join(yield* tempDirectory("vibest-sock-"), "vibest.sock")
        let pings = 0

        const server = http.createServer((_req, res) => {
          pings++
          res.socket?.destroy()
        })

        yield* Effect.acquireRelease(
          Effect.callback<void>((resume) => void server.listen(socket, () => resume(Effect.void))),
          () => Effect.sync(() => server.close()),
        )
        yield* accepts(socket).pipe(Effect.repeat({ until: (up) => up, schedule: Schedule.spaced("20 millis") }))
        const exit = yield* Effect.exit(readPing(socket))
        assert.deepStrictEqual(exit, Exit.succeed(Option.none()))
        assert.strictEqual(pings, 1)
      }).pipe(Effect.scoped, Effect.timeout("10 seconds"), TestClock.withLive),
    15_000,
  )
})
