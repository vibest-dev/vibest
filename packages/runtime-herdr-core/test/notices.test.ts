import { BunServices, BunSocketServer } from "@effect/platform-bun"
import { assert, describe, it } from "@effect/vitest"
import { Hc, SocketConnector } from "@vibest/herdr-core-sdk"
import * as HcBun from "@vibest/herdr-core-sdk/bun"
import type * as VibestPlugin from "@vibest/plugin/builtin"
import { shellQuote } from "@vibest/schema/layout"
import {
  Cause,
  Deferred,
  Effect,
  Fiber,
  FileSystem,
  Layer,
  Option,
  Path,
  Queue,
  Ref,
  Schema,
  type Scope,
  Stream,
} from "effect"
import * as Socket from "effect/socket/Socket"

import { HcConnector, hcTerminal, LABEL, TYPED_LAUNCH_MS, make } from "../src/terminal-runtime.ts"

const shell = { argv: ["/bin/zsh"], cwd: "/tmp", name: "zsh", pid: 100 }
const sleeping = { argv: ["sleep", "5"], cwd: "/tmp", name: "sleep", pid: 101 }
const execing = { argv: [] as Array<string>, cwd: "/tmp", name: "sh", pid: 101 }

type Foreground = typeof shell

const recordedTerminal = (
  foreground: Foreground,
  labels: Readonly<Record<string, string>>,
  place: { readonly address?: string; readonly parent?: string; readonly state?: string } = {},
) =>
  JSON.stringify({
    address: place.address ?? "t1",
    argv: ["/bin/zsh"],
    cols: 200,
    created_ms: 1793929163810,
    cwd: "/tmp",
    die_with_parent: false,
    exit_code: null,
    finished_ms: null,
    foreground,
    identity: "ghostty",
    keep: true,
    labels,
    name: "probe1",
    notify: false,
    parent: place.parent ?? null,
    pid: 100,
    reason: null,
    reported: false,
    rm: false,
    rows: 120,
    screen: "exact",
    signal: null,
    state: place.state ?? "live",
    status: null,
    status_ms: null,
    template: null,
    title: "",
    turn: 0,
  })

const foregroundEvent = (seq: number, foreground: Foreground) =>
  JSON.stringify({
    jsonrpc: "2.0",
    method: "event",
    params: { data: foreground, seq, terminal: "t1", type: "foreground" },
  })

const workingEvent = (seq: number) =>
  JSON.stringify({
    jsonrpc: "2.0",
    method: "event",
    params: { data: { status: { state: "working" } }, seq, terminal: "t1", type: "status" },
  })

const labelledEvent = (seq: number, record: string) =>
  JSON.stringify({
    jsonrpc: "2.0",
    method: "event",
    params: { data: { labels: {}, record: JSON.parse(record) }, seq, terminal: "t1", type: "labels" },
  })

const finishedEvent = (seq: number) =>
  JSON.stringify({ jsonrpc: "2.0", method: "event", params: { data: {}, seq, terminal: "t1", type: "finished" } })

const MISSED = JSON.stringify({ jsonrpc: "2.0", method: "missed", params: {} })

const Request = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ id: Schema.Number, method: Schema.String })),
)

type Subscriber = { readonly push: (line: string) => Effect.Effect<void>; readonly close: Effect.Effect<void> }

const fakeCore = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: "vibest-hc-rt-" })
  const socketPath = path.join(dir, "hc.sock")
  const foreground = yield* Ref.make<Foreground>(shell)
  const labels = yield* Ref.make<Record<string, string>>({ "vibest.runtime": "hc" })
  const calls = yield* Ref.make<ReadonlyArray<string>>([])
  const sent = yield* Ref.make<ReadonlyArray<string>>([])
  const forced = yield* Ref.make<ReadonlyArray<string>>([])
  const reads = yield* Ref.make<ReadonlyArray<number>>([])
  const listed = yield* Ref.make<ReadonlyArray<string>>([])
  const placed = yield* Ref.make<ReadonlyArray<string>>([])
  const subscribers = yield* Queue.unbounded<Subscriber>()

  const serve = (socket: Socket.Socket) =>
    Effect.gen(function* () {
      const pull = yield* Socket.readerString(socket)
      const writer = yield* socket.writer

      const line = yield* Stream.fromPull(
        Effect.succeed(pull.pipe(Effect.catchReason("SocketError", "SocketCloseError", () => Cause.done()))),
      ).pipe(Stream.splitLines, Stream.runHead)

      const text = Option.getOrElse(line, () => "")
      const request = yield* Request(text)
      yield* Ref.update(calls, (all) => [...all, request.method])
      const reply = (result: string) => writer.write(`{"id":${request.id},"jsonrpc":"2.0","result":${result}}\n`)

      const terminalJson = Effect.gen(function* () {
        return recordedTerminal(yield* Ref.get(foreground), yield* Ref.get(labels))
      })

      if (request.method === "events.subscribe") {
        const matching = (yield* Ref.get(labels))["vibest.runtime"] === "hc"
        yield* reply(`{"channel":null,"seq":0,"terminals":[${matching ? yield* terminalJson : ""}]}`)
        const closed = yield* Deferred.make<void>()
        yield* Queue.offer(subscribers, {
          push: (pushed) => writer.write(`${pushed}\n`).pipe(Effect.orDie),
          close: Deferred.succeed(closed, undefined).pipe(Effect.asVoid),
        })
        yield* Deferred.await(closed)
      } else if (request.method === "terminal.get") yield* reply(yield* terminalJson)
      else if (request.method === "terminal.send") {
        const params = (JSON.parse(text) as { params: { text: string; force?: boolean } }).params
        yield* Ref.update(sent, (all) => [...all, params.text])

        if (params.force === true) yield* Ref.update(forced, (all) => [...all, params.text])
        yield* reply('{"started":null,"status":null,"turn":0}')
      } else if (request.method === "terminal.read") {
        const lines = (JSON.parse(text) as { params: { lines: number } }).params.lines
        yield* Ref.update(reads, (all) => [...all, lines])
        const rows = Array.from({ length: 120 + lines }, (_, i) => `row ${i + 1}`).join("\n")
        yield* reply(JSON.stringify({ complete: true, how: "screen", text: rows }))
      } else if (request.method === "terminal.list") {
        yield* reply(`{"hidden_finished":0,"machines":[],"terminals":[${(yield* Ref.get(listed)).join(",")}]}`)
      } else if (request.method === "terminal.label") {
        const params = (JSON.parse(text) as { params?: { terminal?: string; labels?: Record<string, string> } }).params

        if (params?.terminal !== undefined && params.terminal !== "t1")
          yield* Ref.update(placed, (all) => [...all, JSON.stringify(params)])
        else if (params?.labels !== undefined) yield* Ref.update(labels, (cur) => ({ ...cur, ...params.labels }))
        yield* reply(yield* terminalJson)
      }

      yield* writer.write(new Socket.CloseEvent())
    }).pipe(Effect.scoped, Effect.ignore)

  const server = yield* BunSocketServer.make({ path: socketPath })
  yield* Effect.forkScoped(server.run(serve))
  const connector = yield* SocketConnector
  const connect = (at: string) => Hc.make(at).pipe(Effect.provideService(SocketConnector, connector))
  const runtime = yield* make({ socket: socketPath }).pipe(Effect.provideService(HcConnector, { connect }))
  const terminal = hcTerminal(socketPath, "t1", socketPath)
  const seen = yield* Queue.unbounded<VibestPlugin.Runtime.RuntimeEvent>()
  yield* runtime.events.pipe(
    Stream.runForEach((e) => Queue.offer(seen, e)),
    Effect.forkScoped,
  )

  const online = Effect.gen(function* () {
    for (;;) {
      const event = yield* Queue.take(seen)

      if (event.type === "runtime" && event.status.status === "online") return
    }
  })

  const follow = Effect.gen(function* () {
    const sub = yield* Queue.take(subscribers)
    yield* online

    return sub
  })

  return {
    follow,
    runtime,
    foreground,
    labels,
    calls,
    sent,
    forced,
    reads,
    listed,
    placed,
    connect,
    socketPath,
    subscriber: Queue.take(subscribers),
    next: Queue.take(seen),
    terminal,
  }
})

const statusOf = (event: VibestPlugin.Runtime.RuntimeEvent) =>
  event.type === "runtime" ? event.status.status : event.type

const sentCount = (calls: Ref.Ref<ReadonlyArray<string>>) =>
  Ref.get(calls).pipe(Effect.map((all) => all.filter((m) => m === "terminal.send").length))

const live = <A, E>(
  name: string,
  body: Effect.Effect<A, E, Scope.Scope | FileSystem.FileSystem | Path.Path | SocketConnector>,
) =>
  it.live(name, () => body.pipe(Effect.scoped, Effect.provide(Layer.mergeAll(BunServices.layer, HcBun.layer))), 20_000)

describe("runtime-herdr-core against a fake core", () => {
  live(
    "missed events drop the subscription: the runtime goes offline, then online with the next snapshot",
    Effect.gen(function* () {
      const core = yield* fakeCore
      const first = yield* core.follow
      yield* first.push(MISSED)
      assert.strictEqual(statusOf(yield* core.next), "offline")
      yield* core.subscriber
      assert.strictEqual(statusOf(yield* core.next), "online")
    }),
  )

  live(
    "a lost subscription takes the runtime offline at once; it is made again, and its snapshot brings it online",
    Effect.gen(function* () {
      const core = yield* fakeCore
      const first = yield* core.follow
      yield* first.close
      assert.strictEqual(statusOf(yield* core.next), "offline")
      yield* core.subscriber
      assert.strictEqual(statusOf(yield* core.next), "online")
    }),
  )

  live(
    "a typed label keeps the shell running for every reader until it expires, including a runtime started later",
    Effect.gen(function* () {
      const core = yield* fakeCore
      yield* core.follow
      assert.isFalse((yield* core.runtime.process(core.terminal)).running)
      yield* core.runtime.run!(core.terminal, { argv: ["echo", "hi"], env: {} })
      assert.isTrue((yield* core.runtime.process(core.terminal)).running)
      assert.isTrue((yield* core.runtime.process(core.terminal)).running)

      const restarted = yield* make({ socket: core.socketPath }).pipe(
        Effect.provideService(HcConnector, { connect: core.connect }),
      )

      assert.isTrue((yield* restarted.process(core.terminal)).running)
      yield* Ref.update(core.labels, (cur) => ({ ...cur, [LABEL.typed]: String(Date.now() - TYPED_LAUNCH_MS - 1) }))
      assert.isFalse((yield* core.runtime.process(core.terminal)).running)
      assert.isFalse((yield* restarted.process(core.terminal)).running)
      yield* Ref.set(core.foreground, sleeping)
      assert.isTrue((yield* core.runtime.process(core.terminal)).running)
    }),
  )

  live(
    "a job caught inside an exec reads as a bare sh of its own pid: the terminal still runs and no exit is published",
    Effect.gen(function* () {
      const core = yield* fakeCore
      yield* Ref.set(core.foreground, sleeping)
      const sub = yield* core.follow
      yield* Ref.set(core.foreground, execing)
      yield* sub.push(foregroundEvent(1, execing))
      yield* sub.push(workingEvent(2))
      assert.deepStrictEqual(yield* core.next, { type: "status", terminal: core.terminal, status: "working" })
      assert.isTrue((yield* core.runtime.process(core.terminal)).running)
    }),
  )

  live(
    "a terminal labelled into the filter while a program runs in it publishes its exit back at the shell",
    Effect.gen(function* () {
      const core = yield* fakeCore
      yield* Ref.set(core.labels, {})
      yield* Ref.set(core.foreground, sleeping)
      const sub = yield* core.follow
      yield* Ref.set(core.labels, { "vibest.runtime": "hc" })
      yield* sub.push(labelledEvent(1, recordedTerminal(sleeping, { "vibest.runtime": "hc" })))
      yield* Ref.set(core.foreground, shell)
      yield* sub.push(foregroundEvent(2, shell))
      assert.deepStrictEqual(yield* core.next.pipe(Effect.timeout("3 seconds")), {
        type: "exited",
        terminal: core.terminal,
      })
    }),
  )

  live(
    "read asks hc for history only beyond its screen and answers the last lines",
    Effect.gen(function* () {
      const core = yield* fakeCore
      const onScreen = yield* core.runtime.read(core.terminal, 40)
      assert.strictEqual(onScreen.split("\n").length, 40)
      assert.strictEqual(onScreen.split("\n").at(-1), "row 120")
      const beyond = yield* core.runtime.read(core.terminal, 200)
      assert.strictEqual(beyond.split("\n")[0], "row 1")
      assert.deepStrictEqual(yield* Ref.get(core.reads), [0, 80])
    }),
  )

  live(
    "send asks hc to type into a blocked program only when it is forced",
    Effect.gen(function* () {
      const core = yield* fakeCore
      yield* core.runtime.send(core.terminal, { text: "a message" })
      yield* core.runtime.send(core.terminal, { text: "go ahead", force: true })
      assert.deepStrictEqual(yield* Ref.get(core.sent), ["a message", "go ahead"])
      assert.deepStrictEqual(yield* Ref.get(core.forced), ["go ahead"])
    }),
  )

  live(
    "run types the harness's launchEnv, so a detached OpenCode gets OPENCODE_CONFIG_CONTENT, and no caller env (I-473)",
    Effect.gen(function* () {
      const core = yield* fakeCore
      yield* core.follow
      const config = '{"plugin":["vibest"]}'
      const launchEnv = { OPENCODE_CONFIG_CONTENT: config }
      yield* core.runtime.run!(core.terminal, {
        argv: ["opencode"],
        env: { ...launchEnv, API_KEY: "s3cret" },
        launchEnv,
      })
      const typed = (yield* Ref.get(core.sent)).join("\n")
      assert.include(typed, shellQuote(`OPENCODE_CONFIG_CONTENT=${config}`))
      assert.notInclude(typed, "s3cret")
    }),
  )

  live(
    "run types into a busy terminal only after the foreground event back to its shell",
    Effect.gen(function* () {
      const core = yield* fakeCore
      yield* Ref.set(core.foreground, sleeping)
      const sub = yield* core.follow
      const running = yield* Effect.forkChild(core.runtime.run!(core.terminal, { argv: ["echo", "next"], env: {} }))
      yield* Effect.sleep("300 millis")
      assert.strictEqual(yield* sentCount(core.calls), 0)
      yield* Ref.set(core.foreground, shell)
      yield* sub.push(foregroundEvent(1, shell))
      yield* Fiber.join(running)
      assert.strictEqual(yield* sentCount(core.calls), 1)
      assert.deepStrictEqual(yield* core.next, { type: "exited", terminal: core.terminal })
    }),
  )

  live(
    "a subagent whose parent terminal is gone gets its own herdr space and tab, at subscribe and when the parent finishes",
    Effect.gen(function* () {
      const core = yield* fakeCore

      const sub = (address: string, parent: string, session: string, extra: Record<string, string> = {}) =>
        recordedTerminal(
          shell,
          { [LABEL.runtime]: "hc", [LABEL.project]: "prj_a", [LABEL.session]: session, ...extra },
          { address, parent },
        )

      const parent = (state: string) => recordedTerminal(shell, { [LABEL.runtime]: "hc" }, { state })

      const placedAs = (terminal: string, session: string) =>
        JSON.stringify({ terminal, labels: { "herdr.space": "vibest-prj_a", "herdr.tab": `vibest-${session}` } })

      const placedCount = (count: number) =>
        Effect.gen(function* () {
          while ((yield* Ref.get(core.placed)).length < count) yield* Effect.sleep("20 millis")
        }).pipe(Effect.timeout("3 seconds"))

      yield* Ref.set(core.listed, [
        parent("live"),
        sub("t2", "t1", "ses_kept"),
        sub("t3", "t9", "ses_orphan"),
        sub("t4", "t9", "ses_placed", { "herdr.space": "vibest-prj_a" }),
        sub("rohan/t5", "t9", "ses_remote"),
      ])
      const events = yield* core.follow
      yield* placedCount(1)
      assert.deepStrictEqual(yield* Ref.get(core.placed), [placedAs("t3", "ses_orphan")])

      yield* Ref.set(core.listed, [parent("finished"), sub("t2", "t1", "ses_kept")])
      yield* events.push(finishedEvent(1))
      yield* placedCount(2)
      assert.deepStrictEqual((yield* Ref.get(core.placed)).slice(1), [placedAs("t2", "ses_kept")])
    }),
  )
})
