import net from "node:net"

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent"
import { assert, describe, it } from "@effect/vitest"
import { savedSession, testLayer } from "@vibest/cli/fakes/fakes"
import { asCli, test as rpcTest } from "@vibest/cli/fakes/rpc-helpers"
import { type TestServices } from "@vibest/cli/fakes/session"
import { httpServer } from "@vibest/cli/vibestd/platform.bun"
import { connect } from "@vibest/client/client"
import { tempDirectory, projectOf } from "@vibest/core/fakes/directory"
import { CLAUDE, AGY, PI } from "@vibest/core/fakes/harnesses"
import { EXECUTIONS, until, untilVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import * as FakeSpawner from "@vibest/core/fakes/spawner"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { Project } from "@vibest/core/project"
import { noticeEnvelope } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { extension, services, skillsDir, vibestMessage } from "@vibest/harness-pi/src/extension.ts"
import { Pi } from "@vibest/harness-pi/src/pi.ts"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Layout } from "@vibest/schema/layout"
import { Session } from "@vibest/schema/session"
import * as Server from "@vibest/server/server"
import { ConfigProvider, Effect, Exit, FileSystem, Layer, Path, type Schema, Scope } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

type FakeEvent = Schema.JsonObject

type FakeContext = {
  readonly mode?: string
  readonly hasUI?: boolean
  readonly cwd?: string
  readonly isIdle?: () => boolean
  readonly abort?: () => void
  readonly sessionManager?: { readonly getSessionId: () => string }
  readonly ui?: { readonly notify: (message: string) => void }
}

type FakeAnswer = Schema.Json | undefined | void

type FakeHandler = (e: FakeEvent, ctx: FakeContext) => FakeAnswer | Promise<FakeAnswer>

type SentMessage = Parameters<ExtensionAPI["sendMessage"]>[0]

const pulled = { harnesses: [{ ...PI, delivery: "pull" as const }, CLAUDE, AGY] }

const pulling = () => testLayer(pulled)

const test = <E>(
  name: string,
  program: Effect.Effect<void, E, TestServices | Project.Service | Scope.Scope>,
  timeout?: number,
) => rpcTest(name, Effect.scoped(program), pulled, timeout)

const noProcess = FakeSpawner.make(() => Effect.die("unit tests start no process")).layer

const session = (env: Record<string, string>) =>
  Effect.gen(function* () {
    const layout = yield* Layout
    const fs = yield* FileSystem.FileSystem
    const statuses: Array<string> = []
    const unused = Effect.die("unexpected tty operation")

    const file: FileSystem.File = {
      [FileSystem.FileTypeId]: FileSystem.FileTypeId,
      stat: unused,
      seek: () => unused,
      sync: unused,
      read: () => unused,
      readAlloc: () => unused,
      truncate: () => unused,
      writeAll: () => unused,
      write: (bytes: Uint8Array) =>
        Effect.sync(() => {
          statuses.push(new TextDecoder().decode(bytes))

          return bytes.length
        }),
    }

    const noTty = Layer.succeed(
      FileSystem.FileSystem,
      FileSystem.makeNoop({
        ...fs,
        open: (path, options) => (path === "/dev/tty" ? Effect.succeed(file) : fs.open(path, options)),
      }),
    )

    const handlers = new Map<string, Array<FakeHandler>>()
    const messages: Array<{ message: SentMessage; options: Parameters<ExtensionAPI["sendMessage"]>[1] }> = []
    const renderers: Array<unknown> = []

    const fake: Pick<ExtensionAPI, "sendMessage" | "registerToolRenderer"> & {
      on: (event: string, handler: FakeHandler) => () => void
    } = {
      on: (event, handler) => {
        handlers.set(event, [...(handlers.get(event) ?? []), handler])

        return () =>
          handlers.set(
            event,
            (handlers.get(event) ?? []).filter((h) => h !== handler),
          )
      },
      sendMessage: (message, options) => void messages.push({ message, options }),
      registerToolRenderer: (resolver) => void renderers.push(resolver),
    }

    const api = fake as Pick<ExtensionAPI, "on" | "sendMessage" | "registerToolRenderer">

    const emit = (event: string, e: FakeEvent = {}, ctx: FakeContext = {}) =>
      Effect.promise(async () => {
        const results: Array<FakeAnswer> = []
        const full = { sessionManager: { getSessionId: () => "pi-session" }, ...ctx }

        for (const h of handlers.get(event) ?? []) results.push(await h(e, full))

        return results
      })

    const config = ConfigProvider.layer(
      ConfigProvider.fromUnknown({ HOME: layout.home, VIBEST_HOME: layout.home, ...env }),
    )

    yield* Effect.promise(() =>
      Pi.runMain(api, extension.pipe(Layer.provide(Layer.mergeAll(services, noTty, noProcess)), Layer.provide(config))),
    )

    yield* Effect.addFinalizer(() => emit("session_shutdown"))

    return { handlers, messages, renderers, statuses, emit }
  })

const tuiStart = {
  mode: "tui",
  hasUI: true,
  isIdle: () => true,
  sessionManager: { getSessionId: () => "s" },
  ui: { notify: () => {} },
}

const finishExecution = (
  s: { readonly emit: (event: string, e?: FakeEvent, ctx?: FakeContext) => Effect.Effect<ReadonlyArray<FakeAnswer>> },
  ids: ReadonlyArray<number>,
) =>
  Effect.gen(function* () {
    yield* s.emit("message_start", { message: { role: "custom", customType: "vibest", details: { ids } } }, tuiStart)
    yield* s.emit("agent_end", { messages: [] }, tuiStart)
    yield* s.emit("agent_settled", { aborted: false }, tuiStart)
  })

const idsOf = (message: SentMessage) => (message.details as { ids: ReadonlyArray<number> }).ids

const executionEnd = (mode: string, sessionId: string, notes: Array<string> = []) => ({
  mode,
  sessionManager: { getSessionId: () => sessionId },
  ui: { notify: (message: string) => void notes.push(message) },
})

const cli = Effect.gen(function* () {
  const root = yield* makeRepository

  return yield* asCli(yield* connect((yield* Layout).socket), root)
})

const idleRow = <H extends "pi" | "claude">(harnessId: H) => ({
  agent: "general",
  name: "n",
  harnessId,
  provider: null,
  model: null,
  harnessSessionId: null,
  runtime: "herdr",
  terminal: { id: "test/p0" },
  status: "idle" as const,
  startedAt: 1,
  exitedAt: 1,
  executionState: "none" as const,
  executionPromptedAt: 0,
  createdAt: 1,
  lastActiveAt: 1,
})

describe("pi-vibest", () => {
  it("a delivered message renders its header; a message without detail is left to Pi", () => {
    const shown = vibestMessage({
      details: { detail: [{ sender: { type: "vibest" }, text: "w1 exited." }] },
    })

    if (shown === undefined) throw new Error("renderer returned nothing")
    const lines = shown.render(80)
    assert.ok(lines.some((line) => line.includes("Message from Vibest")))
    assert.ok(lines.some((line) => line.includes("w1 exited.")))
    assert.isUndefined(vibestMessage({ details: { ids: [1] } }))
    assert.isUndefined(vibestMessage({}))
  })

  it.effect(
    "Coordinator: while no vibestd answers it waits without starting one, then subscribes to the next vibestd",
    () =>
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const inboxStore = yield* InboxStore.Service
        const layout = yield* Layout
        const fs = yield* FileSystem.FileSystem
        const runtime = yield* FakeRuntime
        yield* runtime.addPane("w1:p8", "ws", "/")
        const row = idleRow("pi")
        yield* sessionStore.insertSession(
          { id: Session.Id.make("ses_aaaaaaaaaaaa0000000000000A"), ...row },
          yield* projectOf("r"),
        )

        const coord = yield* sessionStore.startRoot(
          yield* projectOf("r"),
          "pi",
          {
            runtime: "herdr",
            target: { id: "w1:p8" },
          },
          { agent: "coordinator" },
        )

        yield* inboxStore.insertNoticeTo(coord.sessionId, "survives the gap")
        const [notice] = yield* inboxStore.pendingInbox(coord.sessionId)
        const notes: Array<string> = []

        const s = yield* session({
          VIBEST_SESSION_ID: coord.sessionId,
          VIBEST_CLI_PATH: "/nonexistent-vibest-fixture",
        })

        yield* s.emit(
          "session_start",
          { reason: "startup" },
          { ...tuiStart, ui: { notify: (message: string) => notes.push(message) } },
        )
        yield* TestClock.withLive(Effect.sleep("200 millis"))
        assert.isFalse(yield* fs.exists((yield* Path.Path).join(layout.home, "vibestd.log")))
        assert.deepStrictEqual(notes, [])
        yield* Layer.build(Server.layer.pipe(Layer.provide(httpServer(layout.socket)), Layer.provide(Project.layer)))
        yield* TestClock.adjust("2 seconds")
        yield* until(
          Effect.sync(() => s.messages.length),
          (n) => n === 1,
        )
        assert.deepInclude(s.messages[0]?.message, {
          customType: "vibest",
          content: noticeEnvelope("survives the gap"),
          display: true,
          details: {
            ids: [notice!.id],
            detail: [{ sender: { type: "vibest" }, text: "survives the gap" }],
          },
        })
        assert.deepStrictEqual(notes, [])
      }).pipe(Effect.scoped, Effect.provide(pulling())),
    15_000,
  )

  it.effect(
    "Subagent: an interrupt aborts only the execution it names, once, and waits for that execution's turn to run",
    () =>
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const inbox = yield* Inbox.Service
        const layout = yield* Layout
        const id = Session.Id.make("ses_cccccccccccc0000000000000C")
        const project = yield* projectOf("r")
        yield* sessionStore.insertSession({ id, ...idleRow("pi") }, project)
        const launch = (yield* sessionStore.startExecution(id, 1)).execution
        yield* Layer.build(Server.layer.pipe(Layer.provide(httpServer(layout.socket)), Layer.provide(Project.layer)))
        let idle = true
        let aborts = 0
        const ctx = { ...tuiStart, isIdle: () => idle, abort: () => void aborts++ }

        const s = yield* session({
          VIBEST_SESSION_ID: id,
          VIBEST_CLI_PATH: "vibest",
          VIBEST_PROCESS_ID: String((yield* sessionStore.currentProcessId(id))!),
        })

        const interrupt = (execution: number) =>
          Effect.scoped(Effect.andThen(inbox.interrupt(id, execution), TestClock.withLive(Effect.sleep("300 millis"))))

        yield* s.emit("session_start", { reason: "startup" }, ctx)
        yield* TestClock.withLive(Effect.sleep("300 millis"))
        yield* interrupt(launch)
        assert.strictEqual(aborts, 0, "the launch execution's turn has not started")
        idle = false
        yield* s.emit("message_start", { message: { role: "user", content: "the launch task" } }, ctx)
        assert.strictEqual(aborts, 1, "aborted as its turn starts")
        yield* interrupt(launch)
        assert.strictEqual(aborts, 1, "once")
        yield* interrupt(launch + 1)
        yield* s.emit("message_start", { message: { role: "assistant", content: "" } }, ctx)
        assert.strictEqual(aborts, 1, "not another execution")
      }).pipe(Effect.scoped, Effect.provide(pulling())),
    15_000,
  )

  it.effect(
    "Subagent: a ready report made while no vibestd answers reaches the next vibestd",
    () =>
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const layout = yield* Layout
        const id = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
        const project = yield* projectOf("r")
        yield* sessionStore.insertSession({ id, ...idleRow("pi") }, project)

        const s = yield* session({
          VIBEST_SESSION_ID: id,
          VIBEST_CLI_PATH: "vibest",
        })

        yield* s.emit("session_start", { reason: "startup" }, tuiStart)
        yield* TestClock.withLive(Effect.sleep("200 millis"))
        assert.isUndefined(yield* sessionStore.readyAt(id))
        yield* Layer.build(Server.layer.pipe(Layer.provide(httpServer(layout.socket)), Layer.provide(Project.layer)))
        yield* untilVirtual(sessionStore.readyAt(id), (at) => at !== undefined)
      }).pipe(Effect.scoped, Effect.provide(pulling())),
    15_000,
  )

  it.effect(
    "Subagent: a launch whose first ready and Turn 1 report found no vibestd binds Turn 1 when a ready retry answers before its end",
    () =>
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const sql = yield* SqlClient.SqlClient
        const layout = yield* Layout
        const id = Session.Id.make("ses_abababababab0000000000000A")
        const project = yield* projectOf("r")
        yield* sessionStore.insertSession({ id, ...idleRow("pi") }, project)
        const launch = (yield* sessionStore.startExecution(id, 1)).execution

        const s = yield* session({
          VIBEST_SESSION_ID: id,
          VIBEST_CLI_PATH: "vibest",
          VIBEST_PROCESS_ID: String((yield* sessionStore.currentProcessId(id))!),
        })

        yield* s.emit("session_start", { reason: "startup" }, tuiStart)
        yield* s.emit("input", { type: "input", text: "the launch task", source: "interactive" }, tuiStart)
        yield* Layer.build(Server.layer.pipe(Layer.provide(httpServer(layout.socket)), Layer.provide(Project.layer)))
        yield* untilVirtual(sessionStore.readyAt(id), (at) => at !== undefined)
        yield* TestClock.withLive(Effect.sleep("300 millis"))
        yield* s.emit(
          "agent_end",
          { messages: [{ role: "assistant", content: [{ type: "text", text: "turn 1 reply" }] }] },
          tuiStart,
        )
        yield* s.emit("agent_settled", { aborted: false }, tuiStart)
        yield* until(
          sql<{ id: number; outcome: string | null; reply: string | null }>`SELECT id, outcome, reply FROM execution
            WHERE session_id = ${id}`.pipe(Effect.orDie),
          (rows) => rows.length === 1 && rows[0]?.id === launch && rows[0]?.outcome === "completed",
        )
        assert.strictEqual(
          (yield* sql<{ reply: string | null }>`SELECT reply FROM execution WHERE session_id = ${id}`)[0]?.reply,
          "turn 1 reply",
        )
      }).pipe(Effect.scoped, Effect.provide(pulling())),
    20_000,
  )

  it.effect(
    "Coordinator: a vibestd that stops ends the subscription on its side; the next vibestd's rows still arrive until the session shuts down, and none once vibestd sees the closed connection",
    () =>
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const inboxStore = yield* InboxStore.Service
        const layout = yield* Layout
        const runtime = yield* FakeRuntime
        yield* runtime.addPane("w1:p8", "ws", "/")
        const row = idleRow("claude")
        yield* sessionStore.insertSession(
          { id: Session.Id.make("ses_aaaaaaaaaaaa0000000000000A"), ...row },
          yield* projectOf("r"),
        )

        const coord = yield* sessionStore.startRoot(
          yield* projectOf("r"),
          "pi",
          {
            runtime: "herdr",
            target: { id: "w1:p8" },
          },
          { agent: "coordinator" },
        )

        const vibestd = Server.layer.pipe(Layer.provide(httpServer(layout.socket)), Layer.provide(Project.layer))

        const first = yield* Scope.make()
        yield* Layer.buildWithScope(vibestd, first)
        const notes: Array<string> = []

        const s = yield* session({
          VIBEST_SESSION_ID: coord.sessionId,
          VIBEST_CLI_PATH: "vibest",
        })

        yield* s.emit(
          "session_start",
          { reason: "startup" },
          { ...tuiStart, ui: { notify: (message: string) => notes.push(message) } },
        )
        const report = (message: string) => inboxStore.insertNoticeTo(coord.sessionId, message)
        const contents = Effect.sync(() => s.messages.map((m) => (m.message as { content: string }).content))
        yield* report("first")
        yield* until(contents, (c) => c.length === 1)
        yield* finishExecution(s, idsOf(s.messages[0]!.message))
        yield* Scope.close(first, Exit.void)
        yield* Layer.build(vibestd)
        yield* report("second")
        yield* until(contents, (c) => c.length === 2)
        assert.deepStrictEqual(yield* contents, [noticeEnvelope("first"), noticeEnvelope("second")])
        assert.deepStrictEqual(notes, [])
        const closeSeen = TestClock.withLive(Effect.sleep("500 millis"))
        yield* s.emit("session_shutdown")
        yield* closeSeen
        yield* report("after shutdown")
        yield* TestClock.withLive(Effect.sleep("3 seconds"))
        assert.deepStrictEqual(yield* contents, [noticeEnvelope("first"), noticeEnvelope("second")])
        assert.deepStrictEqual(
          (yield* inboxStore.pendingInbox(coord.sessionId)).map((r) => r.text),
          [noticeEnvelope("after shutdown")],
        )
      }).pipe(Effect.scoped, Effect.provide(pulling())),
    30_000,
  )

  test(
    "with VIBEST_SESSION_ID, resources_discover returns the vibest skills",
    Effect.gen(function* () {
      const s = yield* session({
        VIBEST_SESSION_ID: "ses_cccccccccccc0000000000000C",
        VIBEST_CLI_PATH: "vibest",
      })

      assert.deepStrictEqual(
        yield* s.emit("resources_discover", { type: "resources_discover", cwd: "/", reason: "startup" }),
        [{ skillPaths: [skillsDir] }],
      )
    }),
  )

  test(
    "with VIBEST_SESSION_ID, Pi trusts a folder inside vibest's worktrees without asking and writes no decision; any other folder is left to Pi",
    Effect.gen(function* () {
      const layout = yield* Layout
      const p = yield* Path.Path

      const s = yield* session({
        VIBEST_SESSION_ID: "ses_cccccccccccc0000000000000C",
        VIBEST_CLI_PATH: "vibest",
      })

      const trust = (cwd: string) => s.emit("project_trust", { type: "project_trust", cwd })
      assert.deepStrictEqual(yield* trust(p.join(layout.worktrees, "shop", "a1b2")), [{ trusted: "yes" }])
      assert.deepStrictEqual(yield* trust(layout.worktrees), [{ trusted: "undecided" }])
      assert.deepStrictEqual(yield* trust(p.join(layout.home, "elsewhere")), [{ trusted: "undecided" }])
      assert.deepStrictEqual(yield* trust("/"), [{ trusted: "undecided" }])
    }),
  )

  test(
    "Plain Pi, without VIBEST_SESSION_ID: no handlers but session_shutdown",
    Effect.gen(function* () {
      const s = yield* session({})
      assert.deepStrictEqual([...s.handlers.keys()], ["session_shutdown"])
      assert.deepStrictEqual(s.renderers, [])
    }),
  )

  test(
    "Coordinator: no MCP server, its tool rules allow vibest, and inbox rows arrive as hidden custom messages, never through agent.prompt",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const inboxStore = yield* InboxStore.Service
      yield* runtime.addPane("w1:p7", "ws", "/")
      const row = idleRow("pi")
      yield* sessionStore.insertSession(
        { id: Session.Id.make("ses_aaaaaaaaaaaa0000000000000A"), ...row },
        yield* projectOf("r"),
      )
      yield* sessionStore.insertSession(
        { id: Session.Id.make("ses_bbbbbbbbbbbb0000000000000B"), ...row },
        yield* projectOf("r"),
      )

      const coord = yield* sessionStore.startRoot(
        yield* projectOf("r"),
        "pi",
        {
          runtime: "herdr",
          target: { id: "w1:p7" },
        },
        { agent: "coordinator" },
      )

      yield* inboxStore.insertNoticeTo(coord.sessionId, "<agent-result>one</agent-result>")

      const s = yield* session({
        VIBEST_SESSION_ID: coord.sessionId,
        VIBEST_CLI_PATH: "/opt/vibest/bin/vibest",
      })

      assert.deepStrictEqual(
        yield* s.emit("tool_call", { toolName: "bash", input: { command: "git diff | head" } }, { cwd: "/" }),
        [undefined],
      )
      const bash = (command: string) => s.emit("tool_call", { toolName: "bash", input: { command } }, { cwd: "/" })
      assert.deepStrictEqual(yield* bash("/opt/vibest/bin/vibest run --harness pi 'Fix it.\nKeep $HOME as text.'"), [
        undefined,
      ])
      assert.deepStrictEqual(yield* bash("vibest send abcd1234-abcd-4abc-8abc-abcd1234abcd 'more'"), [undefined])
      assert.deepStrictEqual(yield* bash("/opt/vibest/bin/vibest server start"), [undefined])
      assert.deepStrictEqual(yield* bash("jq . a.json > /tmp/b"), [undefined])
      assert.deepStrictEqual(yield* bash("VIBEST_SESSION_ID= vibest archive abcd1234-abcd-4abc-8abc-abcd1234abcd"), [
        {
          block: true,
          reason: "vibest runs with the agent's own VIBEST_SESSION_ID; a command that changes or clears it is refused.",
        },
      ])
      assert.deepStrictEqual(
        yield* bash('curl --unix-socket "$VIBEST_HOME/vibest.sock" http://vibest/api/hook/pi/ready'),
        [
          {
            block: true,
            reason: "vibest.sock is vibestd's socket, not for agent commands.",
          },
        ],
      )
      assert.deepStrictEqual(yield* s.emit("tool_call", { toolName: "write", input: { path: "a" } }, { cwd: "/" }), [
        undefined,
      ])
      yield* s.emit("session_start", { reason: "startup" }, { mode: "rpc" })
      yield* TestClock.withLive(Effect.sleep("300 millis"))
      assert.deepStrictEqual(s.messages, [])
      assert.strictEqual((yield* inboxStore.pendingInbox(coord.sessionId)).length, 1)
      yield* s.emit("session_start", { reason: "startup" }, tuiStart)
      yield* until(
        Effect.sync(() => s.messages.length),
        (n) => n === 1,
      )
      yield* finishExecution(s, idsOf(s.messages[0]!.message))
      yield* inboxStore.insertNoticeTo(coord.sessionId, "<vibest-agent-message>two</vibest-agent-message>")
      yield* until(
        Effect.sync(() => s.messages.length),
        (n) => n === 2,
      )
      assert.deepStrictEqual(
        s.messages.map((m) => [
          (m.message as { content: string }).content,
          (m.message as { display: boolean }).display,
          m.options,
        ]),
        [
          [noticeEnvelope("<agent-result>one</agent-result>"), true, { triggerTurn: true }],
          [noticeEnvelope("<vibest-agent-message>two</vibest-agent-message>"), true, { triggerTurn: true }],
        ],
      )
      assert.notDeepEqual(idsOf(s.messages[0]!.message), idsOf(s.messages[1]!.message))
      assert.deepStrictEqual(yield* inboxStore.pendingInbox(coord.sessionId), [])
    }),
  )

  test(
    "an input event records what the user typed, in any session; an extension delivery does not",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const sql = yield* SqlClient.SqlClient
      const row = idleRow("pi")
      const typed = Session.Id.make("ses_abcd1234abcd0000000000000A")
      yield* sessionStore.insertSession({ id: typed, ...row }, yield* projectOf("r"))

      const coord = yield* sessionStore.startRoot(
        yield* projectOf("r"),
        "pi",
        {
          runtime: "herdr",
          target: { id: "w1:p7" },
        },
        { agent: "coordinator" },
      )

      const messages = () =>
        sql<{
          input: string
          inbox: number | null
        }>`SELECT input, inbox_id AS inbox FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${typed} ORDER BY id`.pipe(
          Effect.orDie,
        )

      const s = yield* session({
        VIBEST_SESSION_ID: typed,
        VIBEST_CLI_PATH: "vibest",
      })

      yield* s.emit("session_start", { reason: "startup" }, { mode: "rpc" })
      yield* s.emit("input", { type: "input", text: "hello from the pane", source: "interactive" })
      assert.deepStrictEqual(yield* messages(), [{ input: "hello from the pane", inbox: null }])
      yield* s.emit("input", { type: "input", text: "vibest handed this over", source: "extension" })
      yield* s.emit("input", { type: "input", text: "again", source: "interactive" })
      assert.deepStrictEqual(yield* messages(), [{ input: "hello from the pane\nagain", inbox: null }])

      const coordinator = yield* session({
        VIBEST_SESSION_ID: coord.sessionId,
        VIBEST_CLI_PATH: "vibest",
      })

      yield* coordinator.emit("session_start", { reason: "startup" }, { mode: "rpc" })
      yield* coordinator.emit("input", { type: "input", text: "the normal conversation", source: "interactive" })
      assert.deepStrictEqual(
        yield* sql<{
          n: number
        }>`SELECT count(*) AS n FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${coord.sessionId}`.pipe(
          Effect.orDie,
        ),
        [{ n: 1 }],
      )
    }),
  )

  test(
    "the launch execution named by the ready answer binds the first turn once and is cleared after settle; a closed one is not named and an inbox pull binds its own",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const sql = yield* SqlClient.SqlClient
      const project = yield* projectOf("r")
      const id = Session.Id.make("ses_dddddddddddd0000000000000D")
      yield* sessionStore.insertSession({ id, ...idleRow("pi"), exitedAt: null }, project)
      const first = (yield* sessionStore.startExecution(id, 1)).execution
      const processId = (yield* sessionStore.currentProcessId(id))!
      yield* sessionStore.patchLive(id, { ready: 1 })

      const s = yield* session({
        VIBEST_SESSION_ID: id,
        VIBEST_PROCESS_ID: String(processId),
        VIBEST_CLI_PATH: "vibest",
      })

      yield* s.emit("session_start", { reason: "startup" }, tuiStart)
      yield* s.emit("input", { type: "input", text: "initial cli argv prompt", source: "interactive" }, tuiStart)
      yield* until(
        sql<{ started: number | null; typed: string | null }>`SELECT started_at AS started, typed FROM execution
          WHERE session_id = ${id} AND id = ${first}`.pipe(Effect.orDie),
        (rows) => rows[0]?.started !== null,
      )
      assert.isNull(
        (yield* sql<{
          typed: string | null
        }>`SELECT typed FROM execution WHERE session_id = ${id} AND id = ${first}`)[0]?.typed,
      )
      yield* s.emit(
        "agent_end",
        { messages: [{ role: "assistant", content: [{ type: "text", text: "first turn" }] }] },
        tuiStart,
      )
      yield* s.emit("agent_settled", { aborted: false }, tuiStart)
      yield* until(
        sql<{ outcome: string | null; reply: string | null }>`SELECT outcome, reply FROM execution
          WHERE session_id = ${id} AND id = ${first}`.pipe(Effect.orDie),
        (rows) => rows[0]?.outcome === "completed",
      )

      yield* s.emit("input", { type: "input", text: "human follow-up", source: "interactive" }, tuiStart)
      yield* until(
        sql<{ typed: string | null }>`SELECT typed FROM execution WHERE session_id = ${id} AND id > ${first}`.pipe(
          Effect.orDie,
        ),
        (rows) => rows[0]?.typed === "human follow-up",
      )
      yield* s.emit(
        "agent_end",
        { messages: [{ role: "assistant", content: [{ type: "text", text: "follow-up reply" }] }] },
        tuiStart,
      )
      yield* s.emit("agent_settled", { aborted: false }, tuiStart)
      yield* until(
        sql<{ outcome: string | null; reply: string | null }>`SELECT outcome, reply FROM execution
          WHERE session_id = ${id} AND id > ${first}`.pipe(Effect.orDie),
        (rows) => rows[0]?.outcome === "completed" && rows[0]?.reply === "follow-up reply",
      )

      const lost = (yield* sessionStore.startExecution(id, 2)).execution
      yield* sessionStore.closeExecution(id, lost, "lost", { failure: { message: "gone" } })
      const second = (yield* sessionStore.startExecution(id, 3)).execution
      yield* s.emit(
        "agent_end",
        { messages: [{ role: "assistant", content: [{ type: "text", text: "second turn" }] }] },
        tuiStart,
      )
      yield* s.emit("agent_settled", { aborted: false }, tuiStart)
      yield* TestClock.withLive(Effect.sleep("100 millis"))
      assert.strictEqual(
        (yield* sql<{
          outcome: string | null
        }>`SELECT outcome FROM execution WHERE session_id = ${id} AND id = ${second}`)[0]?.outcome,
        null,
      )

      const id2 = Session.Id.make("ses_eeeeeeeeeeee0000000000000E")
      yield* sessionStore.insertSession({ id: id2, ...idleRow("pi"), exitedAt: null }, project)
      const initial = (yield* sessionStore.startExecution(id2, 1)).execution
      yield* sessionStore.closeExecution(id2, initial, "lost", { failure: { message: "gone" } })
      const inboxStore = yield* InboxStore.Service
      yield* inboxStore.insertSend(id2, "pulled question")
      const claimed = (yield* inboxStore.takeInbox(id2, undefined))!.map((row) => row.id)
      const process2 = (yield* sessionStore.currentProcessId(id2))!
      yield* sessionStore.patchLive(id2, { ready: 1 })

      const s2 = yield* session({
        VIBEST_SESSION_ID: id2,
        VIBEST_PROCESS_ID: String(process2),
        VIBEST_CLI_PATH: "vibest",
      })

      yield* s2.emit("session_start", { reason: "startup" }, tuiStart)
      yield* s2.emit(
        "message_start",
        { message: { role: "custom", customType: "vibest", details: { ids: claimed } } },
        tuiStart,
      )
      yield* s2.emit(
        "agent_end",
        { messages: [{ role: "assistant", content: [{ type: "text", text: "pulled reply" }] }] },
        tuiStart,
      )
      yield* s2.emit("agent_settled", { aborted: false }, tuiStart)
      yield* until(
        sql<{ outcome: string | null; reply: string | null }>`SELECT outcome, reply FROM execution
          WHERE session_id = ${id2} AND id > ${initial}`.pipe(Effect.orDie),
        (rows) => rows[0]?.outcome === "completed" && rows[0]?.reply === "pulled reply",
      )
      assert.strictEqual(
        (yield* sql<{
          outcome: string | null
        }>`SELECT outcome FROM execution WHERE session_id = ${id2} AND id = ${initial}`)[0]?.outcome,
        "lost",
      )
    }),
  )

  test(
    "Coordinator: a TUI startup execution reports its session id once; /new, /resume and /fork report before the next execution",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const c = yield* cli

      const launched = yield* c["server.session"]["session.claim"]({
        headers: {},
        payload: {
          agent: "coordinator",
          harness: "pi",
          terminal: { id: "test/p1" },
        },
      })

      assert.isNull(launched.harnessSessionId)
      const saved = savedSession(launched.sessionId)

      const env = {
        VIBEST_SESSION_ID: launched.sessionId,
        VIBEST_CLI_PATH: "vibest",
      }

      const s = yield* session(env)
      yield* s.emit("agent_end", { messages: [] }, executionEnd("rpc", "child"))
      yield* s.emit("agent_end", { messages: [] }, executionEnd("print", "child"))
      yield* s.emit("session_start", { type: "session_start", reason: "startup" }, executionEnd("tui", "s-startup"))
      yield* s.emit("session_start", { type: "session_start", reason: "reload" }, executionEnd("tui", "s-reload"))
      yield* s.emit("session_start", { type: "session_start", reason: "new" }, executionEnd("rpc", "s-rpc"))
      yield* s.emit("session_start", { type: "session_start", reason: "new" }, executionEnd("print", "s-print"))
      assert.strictEqual(yield* until(saved, (id) => id !== null), "s-startup")
      const s1 = `s1:${launched.sessionId}`
      yield* s.emit("agent_end", { messages: [] }, executionEnd("tui", s1))
      yield* until(saved, (id) => id === s1)
      yield* TestClock.withLive(Effect.sleep("300 millis"))
      yield* sessionStore.noteConversation(launched.sessionId, "other")
      yield* s.emit("agent_end", { messages: [] }, executionEnd("tui", s1))
      yield* TestClock.withLive(Effect.sleep("300 millis"))
      assert.strictEqual(yield* saved, "other")
      yield* s.emit("session_start", { type: "session_start", reason: "new" }, executionEnd("tui", "s-new"))
      yield* until(saved, (id) => id === "s-new")
      yield* s.emit("session_start", { type: "session_start", reason: "resume" }, executionEnd("tui", "s-resume"))
      yield* until(saved, (id) => id === "s-resume")
      yield* s.emit("session_start", { type: "session_start", reason: "fork" }, executionEnd("tui", "s-fork"))
      yield* until(saved, (id) => id === "s-fork")
      yield* TestClock.withLive(Effect.sleep("300 millis"))
      assert.strictEqual(
        (yield* c["server.session"]["session.claim"]({
          headers: {},
          payload: {
            agent: "coordinator",
            harness: "pi",
            harnessSession: "continue",
            terminal: { id: "test/p1" },
          },
        })).harnessSessionId,
        "s-fork",
      )
      yield* sessionStore.noteConversation(launched.sessionId, "kept")
      yield* s.emit("agent_end", { messages: [] }, executionEnd("tui", "s-fork"))
      assert.strictEqual(yield* saved, "kept")

      const renewed = yield* c["server.session"]["session.claim"]({
        headers: {},
        payload: {
          agent: "coordinator",
          harness: "pi",
          harnessSession: "new",
          terminal: { id: "test/p1" },
        },
      })

      assert.notStrictEqual(renewed.sessionId, launched.sessionId)
      assert.isNull(renewed.harnessSessionId)
      assert.strictEqual(yield* saved, "kept")
      assert.isNull(yield* savedSession(renewed.sessionId))
    }),
  )

  test(
    "Coordinator: a report vibestd applies after a newer one, even past its timeout, does not overwrite it",
    Effect.gen(function* () {
      const layout = yield* Layout
      const path = yield* Path.Path
      const c = yield* cli

      const launched = yield* c["server.session"]["session.claim"]({
        headers: {},
        payload: {
          agent: "coordinator",
          harness: "pi",
          terminal: { id: "test/p1" },
        },
      })

      const saved = savedSession(launched.sessionId)
      const home = yield* tempDirectory("pi-vibest-slow-")

      const first = {
        held: [] as Array<string | Buffer>,
        released: false,
        answered: false,
        upstream: undefined as net.Socket | undefined,
      }

      let connections = 0

      const proxy = net.createServer((socket) => {
        const isFirst = connections++ === 0
        const upstream = net.connect(layout.socket)

        if (isFirst) first.upstream = upstream
        upstream.on("data", (chunk) => {
          if (isFirst) first.answered = true

          if (!socket.destroyed) socket.write(chunk)
        })
        socket.on("error", () => {})
        socket.on("data", (chunk) => (isFirst && !first.released ? first.held.push(chunk) : upstream.write(chunk)))
      })

      yield* Effect.acquireRelease(
        Effect.callback<void>((resume) => void proxy.listen(path.join(home, "vibest.sock"), () => resume(Effect.void))),
        () => Effect.sync(() => proxy.close()),
      )
      const notes: Array<string> = []

      const s = yield* session({
        VIBEST_SESSION_ID: launched.sessionId,
        VIBEST_CLI_PATH: "vibest",
        VIBEST_HOME: home,
      })

      yield* s.emit("agent_end", { messages: [] }, executionEnd("tui", "s1", notes))
      yield* until(
        Effect.sync(() => first.held.length > 0),
        Boolean,
      )
      yield* s.emit("agent_end", { messages: [] }, executionEnd("tui", "s2", notes))
      yield* until(saved, (id) => id === "s2")
      yield* until(
        Effect.sync(() => notes.length === 1),
        Boolean,
      )
      assert.match(notes[0]!, /^vibest: the root session's conversation may not have been saved/)
      first.released = true

      for (const chunk of first.held) first.upstream!.write(chunk)
      yield* until(
        Effect.sync(() => first.answered),
        Boolean,
      )
      assert.strictEqual(yield* saved, "s1")
    }),
    15000,
  )

  test(
    "Coordinator: the execution never waits for the report; vibestd hanging or gone ends in a warning, and the next execution tries again",
    Effect.gen(function* () {
      const path = yield* Path.Path
      const hanging = yield* tempDirectory("pi-vibest-hang-")
      const server = net.createServer(() => {})
      yield* Effect.acquireRelease(
        Effect.callback<void>(
          (resume) => void server.listen(path.join(hanging, "vibest.sock"), () => resume(Effect.void)),
        ),
        () => Effect.sync(() => server.close()),
      )
      const gone = yield* tempDirectory("pi-vibest-gone-")

      for (const home of [hanging, gone]) {
        const s = yield* session({
          VIBEST_SESSION_ID: "L",
          VIBEST_CLI_PATH: "false",
          VIBEST_HOME: home,
        })

        const notes: Array<string> = []

        for (const execution of [1, 2]) {
          yield* s.emit("agent_end", { messages: [] }, executionEnd("tui", "s1", notes))
          assert.strictEqual(notes.length, execution - 1, "the execution ended before its reply did")
          yield* until(
            Effect.sync(() => notes.length === execution),
            Boolean,
          )
        }

        assert.match(notes[0]!, /^vibest: the root session's conversation may not have been saved/)
      }
    }),
    30000,
  )
})
