import net from "node:net"

import { assert, describe, it } from "@effect/vitest"
import { asCli, client } from "@vibest/cli/fakes/rpc-helpers"
import { httpServer } from "@vibest/cli/vibestd/platform.bun"
import { tempDirectory, projectOf } from "@vibest/core/fakes/directory"
import { EXECUTIONS, until, untilVirtual } from "@vibest/core/fakes/observe"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { Project } from "@vibest/core/project"
import { Drain } from "@vibest/core/runtime/drain"
import { noticeEnvelope } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { skillsDir, vibestMessage } from "@vibest/harness-pi/src/extension.ts"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { EventStream } from "@vibest/schema/event-stream"
import { Layout } from "@vibest/schema/layout"
import { Session } from "@vibest/schema/session"
import * as Server from "@vibest/server/server"
import { Effect, Exit, FileSystem, Layer, Path, Scope, Stream } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

import { pulling, test, session, tuiStart, finishExecution, idsOf, executionEnd, idleRow } from "./pi-session.ts"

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

        yield* inboxStore.sendOnce(coord.sessionId, "survives the gap", { type: "vibest" })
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
    "Subagent: a turn that ends while vibestd is being replaced reaches the next vibestd",
    () =>
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const drain = yield* Drain.Service
        const layout = yield* Layout
        const id = Session.Id.make("ses_adadadadadad0000000000000A")
        yield* sessionStore.insertSession({ id, ...idleRow("pi") }, yield* projectOf("r"))
        const launch = (yield* sessionStore.startExecution(id, 1)).execution
        yield* Layer.build(Server.layer.pipe(Layer.provide(httpServer(layout.socket)), Layer.provide(Project.layer)))

        const s = yield* session({
          VIBEST_SESSION_ID: id,
          VIBEST_CLI_PATH: "vibest",
          VIBEST_PROCESS_ID: String((yield* sessionStore.currentProcessId(id))!),
        })

        yield* s.emit("session_start", { reason: "startup" }, tuiStart)
        yield* s.emit("input", { type: "input", text: "the launch task", source: "interactive" }, tuiStart)
        yield* drain.begin
        yield* until(drain.accept, (accepted) => accepted)
        yield* s.emit(
          "agent_end",
          { messages: [{ role: "assistant", content: [{ type: "text", text: "the reply" }] }] },
          tuiStart,
        )
        yield* s.emit("agent_settled", { aborted: false }, tuiStart)
        assert.strictEqual((yield* sessionStore.getSession(id))?.openExecution?.id, launch)
        yield* drain.reopen
        const after = yield* until(sessionStore.getSession(id), (row) => row?.openExecution === null)
        assert.deepInclude(after?.lastExecution, { id: launch, outcome: "completed", reply: "the reply" })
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
        const report = (message: string) => inboxStore.sendOnce(coord.sessionId, message, { type: "vibest" })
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
    "a dialog of an extension is answered by a client or in the terminal, whichever is first, and closes in the other place",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const id = Session.Id.make("ses_fafafafafafa0000000000000F")
      yield* sessionStore.insertSession({ id, ...idleRow("pi"), exitedAt: null }, yield* projectOf("r"))
      const user = (yield* asCli(yield* client, "r"))["server.session"]
      const shown: Array<string> = []
      let inTerminal: (answer: string | undefined) => void = () => {}

      const dialog = (title: string, opts?: { readonly signal?: AbortSignal }) =>
        new Promise<string | undefined>((resolve) => {
          shown.push(title)
          inTerminal = resolve
          opts?.signal?.addEventListener("abort", () => {
            shown.push("closed")
            resolve(undefined)
          })
        })

      const ui = {
        notify: () => {},
        select: (title: string, _options: Array<string>, opts?: { readonly signal?: AbortSignal }) =>
          dialog(title, opts),
        confirm: (title: string, _message: string, opts?: { readonly signal?: AbortSignal }) =>
          dialog(title, opts).then((answer) => answer === "Yes"),
        input: (title: string, _placeholder?: string, opts?: { readonly signal?: AbortSignal }) => dialog(title, opts),
      }

      const s = yield* session({
        VIBEST_SESSION_ID: id,
        VIBEST_CLI_PATH: "vibest",
        VIBEST_PROCESS_ID: String((yield* sessionStore.currentProcessId(id))!),
      })

      yield* s.emit("session_start", { reason: "startup" }, { ...tuiStart, ui })

      const listed = user["experimental.session.form.list"]({ params: { sessionId: id } }).pipe(
        Effect.map(({ data }) => data),
      )

      const answered = <A>(asked: Promise<A>, choice: string) =>
        Effect.gen(function* () {
          const [form] = yield* until(listed, (open) => open.length === 1)
          yield* user["experimental.session.form.reply"]({
            params: { sessionId: id, formId: form!.id },
            payload: { answer: { q0: choice } },
          })

          return yield* Effect.promise(() => asked)
        })

      assert.strictEqual(yield* answered(ui.select("Which color?", ["Red", "Blue"]), "Blue"), "Blue")
      assert.isTrue(yield* answered(ui.confirm("Delete?", "The file goes."), "Yes"))
      assert.strictEqual(yield* answered(ui.input("Which name?"), "Ada"), "Ada")
      assert.deepStrictEqual(shown, ["Which color?", "closed", "Delete?", "closed", "Which name?", "closed"])

      const declined = ui.select("Which color?", ["Red", "Blue"])
      const [form] = yield* until(listed, (open) => open.length === 1)
      yield* user["experimental.session.form.cancel"]({ params: { sessionId: id, formId: form!.id }, query: {} })
      assert.isUndefined(yield* Effect.promise(() => declined))

      const last = ui.select("Which color?", ["Red", "Blue"])
      yield* until(listed, (open) => open.length === 1)
      inTerminal("Red")
      assert.strictEqual(yield* Effect.promise(() => last), "Red")
      yield* until(listed, (open) => open.length === 0)
    }),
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
      const configured = p.join(layout.home, "elsewhere")
      yield* (yield* FileSystem.FileSystem).writeFileString(
        layout.config,
        JSON.stringify({ worktree: { directory: configured } }),
      )
      assert.deepStrictEqual(yield* trust(p.join(configured, "shop", "a1b2")), [{ trusted: "yes" }])
      assert.deepStrictEqual(yield* trust(p.join(layout.worktrees, "shop", "a1b2")), [{ trusted: "yes" }])
      assert.deepStrictEqual(yield* trust(p.join(configured, "org", "shop")), [{ trusted: "undecided" }])
      assert.deepStrictEqual(yield* trust(p.join(configured, "shop", "a1b2", "src")), [{ trusted: "undecided" }])
    }),
  )

  it.effect(
    "with a relative worktree.directory, Pi resolves it from the session's project folder that vibestd records",
    () =>
      Effect.gen(function* () {
        const sessionStore = yield* SessionStore.Service
        const layout = yield* Layout
        const p = yield* Path.Path
        const team = yield* tempDirectory("team")
        const id = Session.Id.make("ses_cccccccccccc0000000000000C")
        yield* sessionStore.insertSession({ id, ...idleRow("pi") }, yield* projectOf(team))
        yield* Layer.build(Server.layer.pipe(Layer.provide(httpServer(layout.socket)), Layer.provide(Project.layer)))
        yield* (yield* FileSystem.FileSystem).writeFileString(
          layout.config,
          JSON.stringify({ worktree: { directory: ".wt" } }),
        )
        const s = yield* session({ VIBEST_SESSION_ID: id, VIBEST_CLI_PATH: "vibest" })
        const trust = (cwd: string) => s.emit("project_trust", { type: "project_trust", cwd })
        assert.deepStrictEqual(yield* TestClock.withLive(trust(p.join(team, ".wt", "shop", "ab12"))), [
          { trusted: "yes" },
        ])
        assert.deepStrictEqual(yield* TestClock.withLive(trust(team)), [{ trusted: "undecided" }])
      }).pipe(Effect.scoped, Effect.provide(pulling())),
    15_000,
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

      yield* inboxStore.sendOnce(coord.sessionId, "<agent-result>one</agent-result>", { type: "vibest" })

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
      yield* inboxStore.sendOnce(coord.sessionId, "<vibest-agent-message>two</vibest-agent-message>", {
        type: "vibest",
      })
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
    "while Pi streams a steer is taken for the running turn and sent deliverAs steer, and its message_start delivers it into that execution; a prompt typed while it streams takes nothing and a pending follow-up stays pending",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const inboxStore = yield* InboxStore.Service
      const sql = yield* SqlClient.SqlClient
      const id = Session.Id.make("ses_fafafafafafa0000000000000F")
      yield* sessionStore.insertSession({ id, ...idleRow("pi"), exitedAt: null }, yield* projectOf("r"))
      const first = (yield* sessionStore.startExecution(id, 1)).execution
      yield* sessionStore.patchLive(id, { ready: 1 })
      let busy = true
      const ctx = { ...tuiStart, isIdle: () => !busy }

      const s = yield* session({
        VIBEST_SESSION_ID: id,
        VIBEST_PROCESS_ID: String((yield* sessionStore.currentProcessId(id))!),
        VIBEST_CLI_PATH: "vibest",
      })

      yield* s.emit("session_start", { reason: "startup" }, ctx)
      yield* s.emit("input", { type: "input", text: "the task", source: "interactive" }, ctx)
      yield* until(
        sql<{
          started: number | null
        }>`SELECT started_at AS started FROM execution WHERE session_id = ${id} AND id = ${first}`.pipe(Effect.orDie),
        (rows) => rows[0]?.started !== null,
      )
      yield* inboxStore.sendOnce(id, "a steer", undefined, undefined, "steer")
      yield* until(
        Effect.sync(() => s.messages.length),
        (n) => n === 1,
      )
      const sent = s.messages[0]!
      assert.deepStrictEqual(sent.options, { deliverAs: "steer" })
      assert.include((sent.message as { content: string }).content, "Steer: arrived while you worked.")
      yield* s.emit(
        "message_start",
        { message: { role: "custom", customType: "vibest", details: { ids: idsOf(sent.message) } } },
        ctx,
      )
      yield* until(
        sql<{ status: string; execution: number | null }>`SELECT status, recipient_execution_id AS execution FROM inbox
          WHERE recipient_session_id = ${id} AND text LIKE '%a steer%'`.pipe(Effect.orDie),
        (rows) => rows[0]?.status === "delivered" && rows[0]?.execution === first,
      )
      yield* s.emit("agent_end", { messages: [] }, ctx)
      busy = false
      yield* s.emit("agent_settled", { aborted: false }, ctx)
      busy = true
      yield* until(
        sql<{ outcome: string | null }>`SELECT outcome FROM execution WHERE session_id = ${id} AND id = ${first}`.pipe(
          Effect.orDie,
        ),
        (rows) => rows[0]?.outcome === "completed",
      )
      yield* TestClock.withLive(Effect.sleep("300 millis"))
      yield* inboxStore.sendOnce(id, "a follow-up")
      yield* s.emit("input", { type: "input", text: "typed while Pi streams", source: "interactive" }, ctx)
      yield* TestClock.withLive(Effect.sleep("300 millis"))
      assert.deepStrictEqual(
        (yield* inboxStore.pendingInbox(id)).map((r) => r.text),
        ["a follow-up"],
      )
      assert.strictEqual(s.messages.length, 1, "nothing was sent besides the steer")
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
      yield* inboxStore.sendOnce(id2, "pulled question")
      const claimed = (yield* inboxStore.takeInbox(id2, undefined))!.rows.map((row) => row.id)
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

  const chatting = (id: Session.Id) =>
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const sql = yield* SqlClient.SqlClient
      const row = { id, ...idleRow("pi"), provider: "zai", exitedAt: null }
      yield* sessionStore.insertSession(row, yield* projectOf("r"))
      const caller = yield* asCli(yield* client, "r")
      const user = caller["server.session"]
      const params = { sessionId: id }

      const s = yield* session({
        VIBEST_SESSION_ID: id,
        VIBEST_CLI_PATH: "vibest",
        VIBEST_PROCESS_ID: String((yield* sessionStore.currentProcessId(id))!),
      })

      const usage = { read: () => ({ tokens: 4200, contextWindow: 200_000 }) }

      const ctx = {
        ...tuiStart,
        model: { provider: "zai", id: "glm-5.4", reasoning: true },
        thinkingLevel: "high",
        getContextUsage: () => usage.read(),
        modelRegistry: { find: (provider: string, id: string) => ({ provider, id, reasoning: true }) },
        compact: ({ onError }: { readonly onError: (error: Error) => void }) =>
          onError(new Error("Nothing to compact (session too small)")),
      }

      const contextUsage = Effect.map(user["experimental.session.contextUsage"]({ params }), ({ data }) => data)
      yield* s.emit("session_start", { reason: "startup" }, ctx)
      yield* until(contextUsage, (data) => data !== null)

      return {
        s,
        ctx,
        usage,
        contextUsage,
        session: (yield* user["session.get"]({ params })).session,
        commands: (yield* caller["server.command"]["experimental.command.list"]({ query: params })).data,
        switchModel: (model: string, variant: string | null = null) =>
          user["experimental.session.switchModel"]({
            params,
            payload: { model: { providerId: "zai", id: model, variant } },
          }),
        command: (name: string, text: string) =>
          user["experimental.session.command"]({ params, payload: { name, text } }),
        executions: Effect.map(
          sql<{ outcome: string | null }>`SELECT outcome FROM execution
          WHERE session_id = ${id} ORDER BY id`.pipe(Effect.orDie),
          (rows) => rows.map(({ outcome }) => outcome),
        ),
      }
    })

  test(
    "what Pi runs with is listed, and what the person changes in the chat reaches Pi",
    Effect.gen(function* () {
      const { s, ctx, session, commands, contextUsage, switchModel, command, executions } = yield* chatting(
        Session.Id.make("ses_eeeeeeeeeeee0000000000000E"),
      )

      assert.deepInclude(session, { provider: "zai", model: "glm-5.4", variant: "high" })
      assert.deepStrictEqual(yield* contextUsage, { window: { measured: 4200, limit: 200_000 } })
      assert.deepStrictEqual(
        commands.filter(({ terminal }) => !terminal),
        [
          { name: "compact", description: "Compact the conversation", terminal: false },
          { name: "fix", description: "Fix it", terminal: false },
        ],
      )
      assert.includeMembers(
        commands.filter(({ terminal }) => terminal).map(({ name }) => name),
        ["model", "quit", "llama"],
      )

      yield* switchModel("glm-5.4-air", "low")
      yield* switchModel("glm-5.4", "medium")
      assert.deepStrictEqual(s.controls, ["model zai/glm-5.4-air", "effort low", "effort medium"])

      yield* command("fix", "the test")
      yield* until(executions, ([first]) => first === "completed")
      assert.strictEqual(s.controls.at(-1), "say /fix the test")
      assert.isEmpty(s.messages, "a command is not handed over as a message")

      yield* s.emit(
        "session_compact",
        {},
        { ...ctx, getContextUsage: () => ({ tokens: null, contextWindow: 200_000 }) },
      )
      yield* until(contextUsage, (data) => data === null)
    }),
  )

  test(
    "a change that Pi refuses or fails at is told with its reason, and the next one still reaches Pi",
    Effect.gen(function* () {
      const { s, usage, switchModel, command, executions } = yield* chatting(
        Session.Id.make("ses_eeeeeeeeeeee0000000000000F"),
      )

      usage.read = () => {
        throw new Error("no context now")
      }

      const refusal = (model: string, variant?: string) => Effect.map(Effect.flip(switchModel(model, variant)), String)
      assert.match(yield* refusal("locked"), /Pi is not signed in to zai/)
      assert.match(yield* refusal("broken"), /the model list is broken/)
      assert.match(yield* refusal("glm-5.4", "max"), /glm-5.4 has no effort max/)
      yield* switchModel("glm-5.4", "low")
      assert.include(s.controls, "effort low")

      yield* command("compact", "")
      yield* until(executions, ([first]) => first === "failed")
    }),
  )

  test(
    "the text Pi writes is live until its turn ends, also when a message sent meanwhile keeps Pi going; its thinking is live without the words",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const id = Session.Id.make("ses_ffffffffffff0000000000000F")
      yield* sessionStore.insertSession({ id, ...idleRow("pi"), exitedAt: null }, yield* projectOf("r"))
      const user = (yield* asCli(yield* client, "r"))["server.event"]
      const seen: Array<string> = []
      const types = EventStream.WritingEvents.map(({ type }) => type)
      const written = yield* user["event.subscribe"]({ query: { sessionId: id, types } })
      yield* written.pipe(
        Stream.runForEach((event) =>
          Effect.sync(() => seen.push(event.type === "session.text.delta" ? event.data.delta : event.type)),
        ),
        Effect.forkScoped,
      )
      yield* until(
        Effect.sync(() => seen.length),
        (n) => n === 1,
      )
      const s = yield* session({ VIBEST_SESSION_ID: id, VIBEST_CLI_PATH: "vibest" })
      const count = Effect.sync(() => seen.length)
      const text = { type: "text", text: "the first answer" } as const

      const message = (thinking: string, ...content: ReadonlyArray<typeof text>) => ({
        message: { role: "assistant", content: [{ type: "thinking", thinking }, ...content] },
      })

      yield* s.emit("message_update", message("Look"), tuiStart)
      yield* until(count, (n) => n === 2)
      yield* s.emit("message_update", message("Look first"), tuiStart)
      yield* s.emit("message_update", message("Look first", text), tuiStart)
      yield* until(count, (n) => n === 5)
      yield* s.emit("turn_end", { ...message("Look first", text), toolResults: [] }, tuiStart)
      yield* until(count, (n) => n === 6)
      assert.deepStrictEqual(seen, [
        "server.connected",
        "session.reasoning.started",
        "session.reasoning.ended",
        "session.text.started",
        "the first answer",
        "session.text.ended",
      ])
    }),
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
