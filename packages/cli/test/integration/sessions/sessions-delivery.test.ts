import { assert, describe } from "@effect/vitest"
import {
  harnessArgv,
  runInput,
  runWorking,
  idleSession,
  test,
  pick,
  sqlNotices,
} from "@vibest/cli/fakes/sessions-helpers"
import { AttentionStore } from "@vibest/core/attention/store"
import { executionStateOf, exitedAt, terminalOf } from "@vibest/core/database/rows"
import { rootPending, projectOf } from "@vibest/core/fakes/directory"
import { AGY, FIRST_IN_ARGV, PI, PULLING_PI } from "@vibest/core/fakes/harnesses"
import {
  replyOf,
  settled,
  EXECUTIONS,
  processEnds,
  until,
  untilVirtual,
  writeEnd,
  yieldToIo,
} from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { Harnesses } from "@vibest/core/harness/registry"
import type { HarnessDefinition } from "@vibest/core/plugin/domains"
import { Session } from "@vibest/core/session"
import { unwrapped } from "@vibest/core/session/replies"
import { shownTail } from "@vibest/core/session/screen"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { SessionId } from "@vibest/schema/id"
import { Clock, Deferred, Effect, Exit, Fiber, Ref, Scope } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const TRUST_DIALOG_IN_ARGV: HarnessDefinition = {
  ...FIRST_IN_ARGV,
  id: "trust-dialog",
  startup: Effect.succeed((pane) => Effect.andThen(pane.screen, pane.sendKeys(["enter"]))),
}

const longScreen = Array.from({ length: 40 }, (_, i) => `line${i}`.padEnd(65_536, "x")).join("\n")

describe.concurrent("Session", () => {
  test(
    "a harness that reports blocked on its startup dialog right after launch gets the dialog answered from the visible screen only, and its execution waits for its prompt hook",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const started = yield* Deferred.make<string>()
      yield* Ref.set(herdr.onStarted, (session) =>
        herdr
          .updateAgent(session, (a) => ({ ...a, status: "blocked", registerPrompt: false }))
          .pipe(Effect.andThen(Deferred.succeed(started, session))),
      )
      yield* Effect.forkChild(sessions.run(yield* runInput(yield* makeRepository, TRUST_DIALOG_IN_ARGV.id)))
      const id = SessionId.make(yield* Deferred.await(started))
      yield* untilVirtual(herdr.callsTo("send"), (calls) => calls.some((c) => c.keys?.includes("enter") === true))
      const reads = yield* herdr.callsTo("read")
      assert.deepStrictEqual([...new Set(reads.map((r) => r.lines))], [0])
      assert.isDefined(yield* sessionStore.openExecution(id))
      assert.isFalse(yield* sessionStore.executionTaken(id))
      yield* sessionStore.acceptExecution(id, (yield* sessionStore.openExecution(id))!)
      yield* untilVirtual(sessionStore.executionTaken(id), (accepted) => accepted)
    }),
    { harnesses: [PI, TRUST_DIALOG_IN_ARGV] },
  )

  test(
    "send while an execution runs is queued, then delivered merged once the session is idle",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore, inboxStore } = yield* runWorking(yield* makeRepository)
      yield* sessions.send(id, "one")
      yield* sessions.send(id, "two")
      yield* writeEnd(id, "pi", { reply: "status: completed" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* sessions.check(id)
      yield* until(herdr.callsTo("send"), (calls) => calls.at(-1)?.text === "one\n\ntwo")
      yield* settled
      assert.deepStrictEqual(yield* inboxStore.pendingInbox(id), [])
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")
      const sql = yield* SqlClient.SqlClient

      const [execution] = yield* sql<{
        input: string
        inbox: number
      }>`SELECT input, inbox_id AS inbox FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${id} AND status = 'working'`

      const sent = yield* sql<{
        id: number
      }>`SELECT id FROM inbox WHERE recipient_session_id = ${id} AND text IN ('one', 'two') ORDER BY id`

      assert.strictEqual(execution!.input, "one\n\ntwo")
      assert.strictEqual(execution!.inbox, sent[1]!.id)
    }),
    { hooked: ["pi"] },
  )

  test(
    "a prompt typed while a send waits for ready is its own execution; the send waits for it to end",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const { id, sessions } = yield* idleSession(yield* makeRepository)
      const first = yield* herdr.hold("state", id)
      const sending = yield* Effect.forkChild(sessions.send(id, "queued text"))
      yield* first.reached
      const second = yield* herdr.hold("state", id)
      yield* first.release()
      yield* second.reached
      assert.notStrictEqual(executionStateOf((yield* (yield* SessionStore.Service).getSession(id))!), "open")
      yield* sessions.userPrompt(id, "typed during the ready wait")

      const working = sql<{
        input: string
      }>`SELECT input FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${id} AND status = 'working'`.pipe(
        Effect.orDie,
      )

      assert.deepStrictEqual(
        (yield* working).map((row) => row.input),
        ["typed during the ready wait"],
      )
      yield* second.release()
      yield* Fiber.join(sending)
      assert.isFalse((yield* herdr.callsTo("send")).some((call) => call.text === "queued text"))
      yield* writeEnd(id, "pi", { reply: "done" })
      yield* herdr.endExecution(id)
      yield* until(working, (rows) => rows[0]?.input === "queued text")
    }),
    { hooked: ["pi"] },
  )

  test(
    "an echo during the runtime prompt returns without waiting and is not an execution",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const { id, sessions } = yield* idleSession(yield* makeRepository)
      const held = yield* herdr.hold("send", id)
      yield* sessions.send(id, "next")
      yield* held.reached
      yield* sessions.userPrompt(id, "echo of the paste")
      assert.deepStrictEqual(
        yield* sql<{
          input: string
        }>`SELECT input FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${id} AND input = 'echo of the paste'`.pipe(
          Effect.orDie,
        ),
        [],
      )
      yield* held.release()
      yield* until(herdr.callsTo("send"), (calls) => calls.at(-1)!.text === "next")
      assert.deepStrictEqual(
        yield* sql<{
          input: string
        }>`SELECT input FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${id} AND input = 'echo of the paste'`.pipe(
          Effect.orDie,
        ),
        [],
      )
    }),
    { hooked: ["pi"] },
  )

  test(
    "a typed prompt during check is recorded at once, without waiting for the lock check holds",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const { id, sessions } = yield* idleSession(yield* makeRepository)
      const held = yield* herdr.hold("state", id)
      const checking = yield* Effect.forkChild(sessions.check(id))
      yield* held.reached
      yield* sessions.userPrompt(id, "step in")
      assert.deepStrictEqual(
        yield* sql<{
          input: string
          status: string
        }>`SELECT input, status FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${id} AND status = 'working'`.pipe(
          Effect.orDie,
        ),
        [{ input: "step in", status: "working" }],
      )
      yield* held.release()
      yield* Fiber.join(checking)
    }),
    { hooked: ["pi"] },
  )

  test(
    "a reply after a late start report while confirm gives up is delivered, and the batch stays delivered",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* sessionStore.startRoot(
        yield* projectOf(repo),
        "pi",
        {
          runtime: RUNTIME,
          target: { id: "test/coord" },
        },
        { agent: "coordinator" },
      )
      const { sessionId: id } = yield* sessions.run(yield* runInput(repo))
      yield* untilVirtual(
        sessionStore.getSession(id),
        (w) => (w ? executionStateOf(w) : undefined) === "not_started",
        "1 second",
      )
      yield* sessions.send(id, "next")
      yield* until(sessionStore.getSession(id), (w) => (w ? executionStateOf(w) : undefined) === "open")
      yield* sessions.userPrompt(id, "next")
      yield* writeEnd(id, "pi", { reply: "status: completed\nsummary: landed" }, 120_000)
      yield* untilVirtual(sessionStore.getSession(id), (w) => (w ? executionStateOf(w) : undefined) === "completed")
      yield* untilVirtual(
        sql<{
          status: string
        }>`SELECT status AS status FROM inbox WHERE recipient_session_id = ${id} AND text = 'next'`.pipe(Effect.orDie),
        (rows) => rows[0]?.status === "delivered",
      )
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
      assert.include(yield* replyOf(id), "landed")
      const notStarted = (yield* sqlNotices(id)).filter((message) => message.includes("did not start"))
      assert.strictEqual(notStarted.length, 1)
      assert.include(notStarted[0], "(pi may be signed out: sign in with pi)")
      assert.deepStrictEqual(
        yield* sql<{
          status: string
        }>`SELECT status AS status FROM inbox WHERE recipient_session_id = ${id} AND text = 'next'`.pipe(Effect.orDie),
        [{ status: "delivered" }],
      )
    }),
    { promptsIgnored: true, hooked: ["pi"] },
  )

  test(
    "a first message the harness never starts ends not_started with the terminal tail in its failure and in the creator's notice",
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* sessionStore.startRoot(
        yield* projectOf(repo),
        "pi",
        {
          runtime: RUNTIME,
          target: { id: "test/coord" },
        },
        { agent: "coordinator" },
      )
      const { sessionId: id } = yield* sessions.run(yield* runInput(repo))
      yield* untilVirtual(
        sessionStore.getSession(id),
        (w) => (w ? executionStateOf(w) : undefined) === "not_started",
        "1 second",
      )
      const reply = (yield* sessionStore.latestReply(id))!
      assert.strictEqual(reply.outcome, "not_started")
      assert.include(reply.failure, "did not start working on its first message")
      assert.include(reply.failure, `lines read are saved to `)
      assert.include(reply.failure, `):\n\n${shownTail(longScreen)}`)
      const notice = (yield* sqlNotices(id)).find((message) => message.includes("did not start working"))
      assert.include(notice, `):\n\n${shownTail(longScreen)}`)
      const own = terminalOf((yield* sessionStore.getSession(id))!)?.target.id
      const reads = (yield* (yield* FakeRuntime).callsTo("read")).filter((r) => r.terminal === own)
      assert.deepStrictEqual([...new Set(reads.map((r) => r.lines))], [0])
    }),
    { promptsIgnored: true, hooked: ["pi"], screen: longScreen },
  )

  test(
    "a harness that exits after it was seen running, before it took its first message, is reported as an exit without waiting for the ready timeout",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* Session.Service
      const { sessionId: id } = yield* sessions.run(yield* runInput(yield* makeRepository))
      yield* until(runtime.callsTo("process"), (calls) => calls.length > 0)
      const terminal = terminalOf((yield* sessionStore.getSession(id))!)!.target["id"]!
      yield* runtime.updateAgent(id, (agent) => ({ ...agent, alive: false }))
      yield* runtime.events.publish({ type: "exited", terminal: { id: terminal } })

      const notices = yield* until(sqlNotices(id), (all) =>
        all.some((message) => message.includes("exited before it started working")),
      )

      assert.isUndefined(notices.find((message) => message.includes("did not start working")))
      assert.isNotNull(exitedAt((yield* sessionStore.getSession(id))!))
    }),
    { promptsIgnored: true, hooked: ["pi"] },
  )

  test(
    "a typed start whose command has not left the shell yet is not an exit: the harness starts later and takes its first message",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* Session.Service
      yield* Ref.set(runtime.onStarted, (session) =>
        runtime.updateAgent(session, (agent) => ({ ...agent, alive: false })),
      )
      const { sessionId: id } = yield* sessions.run(yield* runInput(yield* makeRepository))
      yield* until(runtime.callsTo("process"), (calls) => calls.length > 0)
      yield* yieldToIo
      yield* runtime.updateAgent(id, (agent) => ({ ...agent, alive: true, status: "working" }))
      yield* sessionStore.acceptExecution(id, (yield* sessionStore.openExecution(id))!)
      yield* TestClock.adjust("1 second")
      yield* settled
      const row = (yield* sessionStore.getSession(id))!
      assert.isNull(exitedAt(row))
      assert.strictEqual(executionStateOf(row), "open")
    }),
    { promptsIgnored: true, hooked: ["pi"] },
  )

  test(
    "a start report while a write is still in flight does not deliver that batch",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* idleSession(yield* makeRepository)
      const held = yield* herdr.hold("send", id)
      yield* sessions.send(id, "next")
      yield* held.reached
      yield* sessions.userPrompt(id, "next")
      yield* writeEnd(id, "pi", { reply: "status: completed\nsummary: landed" }, 5_000)
      yield* held.release("busy")

      yield* until(
        sessionStore.getSession(id),
        (w): w is NonNullable<typeof w> => (w ? executionStateOf(w) : undefined) === "completed",
      )

      yield* settled
      assert.deepStrictEqual(
        yield* sql<{
          status: string
        }>`SELECT status AS status FROM inbox WHERE recipient_session_id = ${id} AND text = 'next'`.pipe(Effect.orDie),
        [{ status: "delivering" }],
      )
      assert.include(yield* replyOf(id), "landed")
      assert.isUndefined(
        (yield* sqlNotices(id)).find((message) => message.includes("did not start") || message.includes("send: busy")),
      )
    }),
    { hooked: ["pi"] },
  )

  test(
    "a refused prompt with no result file still closes the execution and fails the batch",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* idleSession(yield* makeRepository)
      const held = yield* herdr.hold("send", id)
      yield* sessions.send(id, "next")
      yield* held.reached
      yield* held.release("busy")
      yield* until(sqlNotices(id), (all) => all.at(-1)?.includes("send: busy") === true)
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "not_started")
      assert.deepStrictEqual(
        yield* sql<{
          status: string
        }>`SELECT status AS status FROM inbox WHERE recipient_session_id = ${id} AND text = 'next'`.pipe(Effect.orDie),
        [{ status: "failed" }],
      )
    }),
    { hooked: ["pi"] },
  )

  test(
    "a refused prompt fails only that message and tells the owner; one accepted during it is not failed with it",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository)
      yield* writeEnd(id, "pi", { reply: "status: completed" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      const sql = yield* SqlClient.SqlClient

      const all = (receiverId: string) =>
        sql<{
          id: number
          status: string
        }>`SELECT id, status AS status FROM inbox WHERE recipient_session_id = ${receiverId} AND sender_type != 'vibest' AND id > (SELECT min(id) FROM inbox WHERE recipient_session_id = ${receiverId} AND sender_type != 'vibest') ORDER BY id`.pipe(
          Effect.orDie,
        )

      const held = yield* herdr.hold("send", id)
      yield* sessions.send(id, "first")
      yield* held.reached
      yield* sessions.send(id, "second")
      const [first, second] = (yield* all(id)).map((r) => r.id)
      assert.deepStrictEqual(
        (yield* all(id)).map((r) => r.status),
        ["delivering", "pending"],
      )
      yield* held.release("failed")
      const notices = yield* until(sqlNotices(id), (rows) => rows.some((message) => message.includes("send: failed")))
      assert.match(notices.at(-1)!, /^A message to .* was not delivered: .*send: failed/)
      assert.match(notices.at(-1)!, /\n\nfirst$/)
      assert.notMatch(notices.at(-1)!, /second/)
      const rows = yield* until(all(id), (list) => list[1]?.status === "delivering")
      assert.deepStrictEqual(
        rows.map((row) => [row.id, row.status]),
        [
          [first, "failed"],
          [second, "delivering"],
        ],
      )
      assert.deepStrictEqual(
        (yield* herdr.callsTo("send")).map((call) => unwrapped(call.text!)),
        ["first", "second"],
      )
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")
    }),
    { hooked: ["pi"] },
  )

  test(
    "the connection breaks after the hand-over: possibly delivered, not sent again, and the execution the session never started closes",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore, inboxStore } = yield* runWorking(yield* makeRepository)
      yield* writeEnd(id, "pi", { reply: "status: completed" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      const notices = sqlNotices(id)

      const held = yield* herdr.hold("send", id)
      yield* sessions.send(id, "first")
      yield* held.reached
      yield* sessions.send(id, "second")
      yield* held.release("unreachable")
      yield* sessions.check(id)
      yield* sessions.check(id)
      assert.deepStrictEqual(pick(yield* sessionStore.getSession(id)), { status: "idle", executionState: "open" })
      assert.deepStrictEqual(
        (yield* inboxStore.pendingInbox(id)).map((r) => r.text),
        ["second"],
      )

      for (let i = 0; i < 3; i++) {
        yield* TestClock.adjust("10 seconds")
        yield* sessions.check(id)
        yield* settled
      }

      assert.deepStrictEqual(
        (yield* herdr.callsTo("send")).map((c) => unwrapped(c.text!)),
        ["first", "second"],
      )
      assert.deepStrictEqual(yield* inboxStore.pendingInbox(id), [])
      assert.deepStrictEqual(
        (yield* inboxStore.inboxWithStatus(id, "delivering")).map((r) => r.text),
        ["first", "second"],
      )
      const later = yield* notices
      assert.strictEqual(later.length, 1)
      assert.include(later[0], "did not start the execution it was sent; it takes queued messages again")
    }),
    { hooked: ["pi"] },
  )

  test(
    "agy: herdr reports no session id, so the execution end's conversation id is kept and the session resumes with it",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, "agy")
      assert.isNull((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null)
      yield* writeEnd(id, "agy", { conversationId: "c-123", text: "status: completed" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null, "c-123")
      const integration = yield* Integration.Service
      const current = (yield* sessionStore.currentProcessId(id))!
      yield* integration.prompt(
        { id, harness: "agy", process: current - 1 },
        JSON.stringify({ hookEventName: "PreInvocation", conversationId: "c-stale" }),
      )
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null, "c-123")
      yield* integration.prompt(
        { id, harness: "agy", process: current },
        JSON.stringify({ hookEventName: "PreInvocation" }),
      )
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null, "c-123")
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      yield* sessions.check(id)
      yield* until(sessionStore.getSession(id), (row) => (row ? exitedAt(row) : undefined) != null)
      const starts = (yield* herdr.callsTo("open")).length
      yield* sessions.send(id, "next")
      const calls = yield* until(herdr.callsTo("open"), (c) => c.length > starts)
      assert.deepStrictEqual(harnessArgv(calls.at(-1)!.argv).slice(0, 3), ["agy", "--conversation", "c-123"])
      yield* writeEnd(id, "agy", { conversationId: "c-other", text: "status: completed" }, 5000)
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null, "c-other")
      yield* herdr.updateAgent(id, (a) => ({ ...a, session: "h-9" }))
      yield* sessions.check(id)
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null, "h-9")
      const resumed = (yield* sessionStore.currentProcessId(id))!
      yield* integration.executionEnd(
        { id, harness: "agy", process: resumed },
        JSON.stringify({ hookEventName: "Stop", conversationId: "c-123" }),
      )
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null, "c-123")
    }),
  )

  test(
    "agy: a hook from an earlier process does not record its conversation id",
    Effect.gen(function* () {
      const integration = yield* Integration.Service
      const { id, sessionStore } = yield* runWorking(yield* makeRepository, "agy")
      const current = (yield* sessionStore.currentProcessId(id))!
      const event = JSON.stringify({ hookEventName: "PreInvocation", conversationId: "c-old" })
      yield* integration.prompt({ id, harness: "agy", process: current - 1 }, event)
      assert.isNull((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null)
      yield* integration.prompt({ id, harness: "agy", process: current }, event)
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null, "c-old")
    }),
  )

  test(
    "a root session whose harness reports its execution ends but does not pull its inbox gets a queued message typed when idle",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* herdr.seedAgent("test/agy-entry")

      const { sessionId } = yield* sessionStore.startRoot(
        yield* projectOf(repo),
        "agy",
        { runtime: RUNTIME, target: { id: "test/agy-entry" } },
        { agent: "coordinator" },
      )

      yield* sessionStore.patchLive(sessionId, { ready: yield* Clock.currentTimeMillis })
      yield* sessions.send(sessionId, "hello entry")
      yield* untilVirtual(herdr.callsTo("send"), (calls) =>
        calls.some((c) => c.terminal === "test/agy-entry" && c.text?.includes("hello entry") === true),
      )
    }),
  )

  test(
    "typed delivery presses no keys before a message, so a draft in the input box is kept; after vibest interrupts an execution it typed, even once the harness echoed its text as a submitted prompt, the clear keys follow the interrupt key, and not after one the person typed",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const { id, sessions } = yield* runWorking(repo, "grok")
      const grokTerminal = (yield* herdr.terminalOf(id))?.id

      const keysTo = Effect.map(herdr.callsTo("send"), (calls) =>
        calls.filter((c) => c.terminal === grokTerminal).flatMap((c) => (c.keys === undefined ? [] : [c.keys])),
      )

      const first = yield* Effect.forkChild(sessions.interrupt(id))
      yield* untilVirtual(keysTo, (keys) => keys.length === 1)
      yield* writeEnd(id, "grok", { text: "" })
      yield* TestClock.adjust("20 seconds")
      yield* Fiber.join(first)
      assert.deepStrictEqual(yield* keysTo, [["ctrl+c"], ["ctrl+a", "ctrl+k"]])
      yield* sessions.send(id, "next")
      yield* until(herdr.callsTo("send"), (calls) => calls.some((c) => c.text?.includes("next") === true))
      assert.deepStrictEqual(yield* keysTo, [["ctrl+c"], ["ctrl+a", "ctrl+k"]])
      const typed = (yield* herdr.callsTo("send")).find((c) => c.text?.includes("next") === true)?.text
      yield* sessions.userPrompt(id, typed!)
      yield* herdr.updateAgent(id, (agent) => ({ ...agent, status: "working", seq: agent.seq + 1 }))
      const echoed = yield* Effect.forkChild(sessions.interrupt(id))
      yield* untilVirtual(keysTo, (keys) => keys.length === 3)
      yield* writeEnd(id, "grok", { text: "" })
      yield* TestClock.adjust("20 seconds")
      yield* Fiber.join(echoed)
      assert.deepStrictEqual(yield* keysTo, [["ctrl+c"], ["ctrl+a", "ctrl+k"], ["ctrl+c"], ["ctrl+a", "ctrl+k"]])
      yield* writeEnd(id, "grok", { text: "status: completed" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      yield* sessions.userPrompt(id, "typed by the person")
      yield* herdr.updateAgent(id, (agent) => ({ ...agent, status: "working", seq: agent.seq + 1 }))
      const second = yield* Effect.forkChild(sessions.interrupt(id))
      yield* untilVirtual(keysTo, (keys) => keys.length === 5)
      yield* writeEnd(id, "grok", { text: "" })
      yield* TestClock.adjust("20 seconds")
      yield* Fiber.join(second)
      assert.deepStrictEqual(yield* keysTo, [
        ["ctrl+c"],
        ["ctrl+a", "ctrl+k"],
        ["ctrl+c"],
        ["ctrl+a", "ctrl+k"],
        ["ctrl+c"],
      ])
    }),
  )

  test(
    "the user typing into a session's terminal answers its open item; typing into the execution that opened leaves the next item alone",
    Effect.gen(function* () {
      const attention = yield* AttentionStore.Service
      const { id, row, sessions } = yield* idleSession(yield* makeRepository)

      const asker = {
        type: "session",
        environmentId: (yield* SessionStore.Service).environmentId,
        sessionId: id,
      } as const

      const asked = yield* attention.open(row.projectId, id, { summary: "approve the plan?" }, asker)
      yield* sessions.userPrompt(id, "yes, approved")
      assert.isNotNull((yield* attention.get(row.projectId, asked.attentionId)).resolvedAt)
      const next = yield* attention.open(row.projectId, id, { summary: "and the tests?" }, asker)
      yield* sessions.userPrompt(id, "a message from another agent")
      assert.isNull((yield* attention.get(row.projectId, next.attentionId)).resolvedAt)
    }),
  )

  test(
    "a harness that takes its first message in its launch argv and reports its start and end before vibestd looks: one execution, opened before the process started, carries the task and completes; nothing is typed",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      yield* Ref.set(herdr.onStarted, (session) =>
        Effect.gen(function* () {
          const who = { id: SessionId.make(session), harness: FIRST_IN_ARGV.id }
          yield* herdr.updateAgent(session, (a) => ({ ...a, status: "unknown", registerPrompt: false }))
          yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation" }))
          yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
        }),
      )
      const { sessionId: id } = yield* sessions.run(yield* runInput(yield* makeRepository, "first"))
      yield* until(sessionStore.getSession(id), (row) => row !== undefined && executionStateOf(row) === "completed")
      yield* settled
      const sql = yield* SqlClient.SqlClient

      const executions = yield* sql<{
        status: string
        input: string
      }>`SELECT status, input FROM ${sql.literal(EXECUTIONS)} e WHERE e.session_id = ${id}`.pipe(Effect.orDie)

      assert.deepStrictEqual(
        executions.map((e) => [e.status, e.input.includes("do it")]),
        [["completed", true]],
      )
      const [open] = yield* herdr.callsTo("open")
      assert.include(open!.argv.slice(-2).join(" "), "--first")
      assert.include(open!.argv.at(-1)!, "do it")
      assert.isFalse((yield* herdr.callsTo("send")).some((call) => call.text !== undefined))
    }),
    { harnesses: [PI, FIRST_IN_ARGV] },
  )

  test(
    "a resume of a harness that takes its first message in its launch argv whose start fails closes the execution it opened, so the next send resumes again",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      yield* Ref.set(herdr.onStarted, (session) =>
        Effect.gen(function* () {
          const who = { id: SessionId.make(session), harness: FIRST_IN_ARGV.id }
          yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation" }))
          yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
        }),
      )
      const { sessionId: id } = yield* sessions.run(yield* runInput(yield* makeRepository, "first"))
      yield* until(sessionStore.getSession(id), (row) => row !== undefined && executionStateOf(row) === "completed")
      yield* sessionStore.noteConversation(id, "conversation-1")
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      yield* sessions.check(id)
      yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)
      const placed = (yield* herdr.callsTo("open")).length
      const held = yield* herdr.hold("open", id)
      yield* sessions.send(id, "again")
      yield* held.reached
      yield* held.release("failed")
      yield* until(sessionStore.openExecution(id), (open) => open === undefined)
      yield* sessions.send(id, "once more")
      const opens = yield* until(herdr.callsTo("open"), (calls) => calls.length === placed + 2)
      assert.include(opens.at(-1)!.argv.at(-1)!, "once more")
    }),
    { harnesses: [PI, FIRST_IN_ARGV] },
  )

  test(
    "a resume whose harness never becomes ready is a failed start: the message fails, and its sender, who also started the session, gets one notice for both",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore, inboxStore, entryId } = yield* runWorking(
        yield* makeRepository,
        PULLING_PI.id,
      )
      yield* writeEnd(id, PULLING_PI.id, { reply: "done", executionId: (yield* sessionStore.openExecution(id))! })
      yield* sessionStore.noteConversation(id, "conversation-1")
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      yield* sessions.check(id)
      yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)
      yield* Ref.set(herdr.onStarted, () => Effect.void)
      const before = (yield* sqlNotices(id)).length
      yield* sessions.send(id, "RESUME-ME", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: entryId,
      })
      yield* untilVirtual(processEnds(id), (ends) => ends.length === 2, "5 seconds")
      assert.deepStrictEqual(yield* processEnds(id), ["exited", "launch_failed"])
      assert.deepStrictEqual(
        (yield* inboxStore.inboxWithStatus(id, "failed")).map((row) => unwrapped(row.text)),
        ["RESUME-ME"],
      )
      const sql = yield* SqlClient.SqlClient

      const told = yield* sql<{ text: string }>`SELECT text FROM inbox
        WHERE recipient_session_id = ${entryId} AND sender_type = 'vibest' AND instr(text, 'RESUME-ME') > 0`.pipe(
        Effect.orDie,
      )

      assert.lengthOf(told, 1)
      assert.include(told[0]!.text, "did not become ready")
      assert.lengthOf(yield* sqlNotices(id), before + 1)
    }),
    { harnesses: [PI, PULLING_PI] },
  )

  test(
    "agy on a runtime with no status for it: the task is in its launch argv; a prompt hook without text starts that execution without setting a status or delivering anything else, and an unkeyed end finishes it",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* Ref.set(herdr.onStarted, (session) =>
        herdr.updateAgent(session, (a) => ({ ...a, status: "unknown", registerPrompt: false })),
      )
      const { sessionId: id } = yield* sessions.run(yield* runInput(repo, "agy"))
      yield* until(sessionStore.getSession(id), (w) => !!w && (w.process?.placedAt ?? null) !== null)

      for (let i = 0; i < 20; i++) yield* untilVirtual(Effect.succeed(0), () => true)
      assert.deepStrictEqual(yield* herdr.callsTo("send"), [])
      assert.include((yield* herdr.callsTo("open"))[0]!.argv.at(-1)!, "do it")
      const integration = yield* Integration.Service
      const who = { id, harness: AGY.id }
      const thought = JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 })
      const sql = yield* SqlClient.SqlClient

      const before = yield* sql<{
        started: number | null
        delivered: number
      }>`SELECT
          (SELECT count(*) FROM execution WHERE session_id = ${id} AND started_at IS NOT NULL) AS started,
          (SELECT count(*) FROM inbox WHERE recipient_session_id = ${id} AND status = 'delivered') AS delivered`

      yield* integration.prompt(who, thought)
      assert.strictEqual((yield* sessionStore.getSession(id))!.status, "unknown")
      assert.isTrue(yield* sessionStore.executionTaken(id))

      const after = yield* sql<{
        started: number | null
        delivered: number
      }>`SELECT
          (SELECT count(*) FROM execution WHERE session_id = ${id} AND started_at IS NOT NULL) AS started,
          (SELECT count(*) FROM inbox WHERE recipient_session_id = ${id} AND status = 'delivered') AS delivered`

      assert.deepStrictEqual(after, [{ ...before[0]!, started: 1 }])
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
      const finished = (yield* sessionStore.getSession(id))!
      assert.strictEqual(executionStateOf(finished), "completed")
      assert.strictEqual(finished.status, "unknown")
      assert.isFalse((yield* herdr.callsTo("send")).some((c) => c.keys?.includes("enter")))
    }),
  )

  test(
    "a send to a session whose harness no plugin provides any more fails with HarnessUnavailable in its notice",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const harnesses = yield* Harnesses.Service
      const loaded = yield* Scope.make()
      yield* harnesses.transform((editor) => editor.add({ ...PI, id: "leaving-pi" })).pipe(Scope.provide(loaded))
      const { id, sessions } = yield* runWorking(yield* makeRepository, "leaving-pi")
      yield* writeEnd(id, "leaving-pi", { reply: "status: completed" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* Scope.close(loaded, Exit.void)
      assert.strictEqual((yield* Effect.flip(harnesses.get("leaving-pi")))._tag, "HarnessUnavailable")
      yield* sessions.send(id, "hello")
      const [notice] = yield* until(sqlNotices(id), (rows) => rows.length === 1)
      assert.match(notice!, /^A message to .* was not delivered: no plugin provides harness leaving-pi; loaded: /)
      assert.strictEqual(notice!.split("\n\n").at(-1), "hello")
      yield* sessions.check(id)
    }),
    { hooked: ["leaving-pi"] },
  )

  {
    const failing = Deferred.makeUnsafe<void>()
    const go = Deferred.makeUnsafe<void>()
    test(
      "a failed delivery marks its rows failed under the session lock: a check meanwhile does not deliver them as well",
      Effect.gen(function* () {
        const herdr = yield* FakeRuntime
        const sql = yield* SqlClient.SqlClient
        const harnesses = yield* Harnesses.Service
        const loaded = yield* Scope.make()
        yield* harnesses.transform((editor) => editor.add({ ...PI, id: "leaving-pi" })).pipe(Scope.provide(loaded))
        const { id, sessions } = yield* runWorking(yield* makeRepository, "leaving-pi")
        yield* writeEnd(id, "leaving-pi", { reply: "status: completed" })
        yield* herdr.endExecution(id)
        yield* sessions.check(id)
        yield* Scope.close(loaded, Exit.void)
        yield* sessions.send(id, "hello")
        yield* Deferred.await(failing)
        yield* harnesses
          .transform((editor) => editor.add({ ...PI, id: "leaving-pi" }))
          .pipe(Scope.provide(yield* Scope.make()))
        const checking = yield* Effect.forkChild(sessions.check(id))

        for (let i = 0; i < 30; i++) yield* yieldToIo
        yield* Deferred.succeed(go, undefined)
        yield* Fiber.join(checking)
        yield* settled

        const [row] = yield* sql<{
          status: string
        }>`SELECT status AS status FROM inbox WHERE recipient_session_id = ${id} AND text = 'hello'`.pipe(Effect.orDie)

        const sent = (yield* herdr.callsTo("send")).filter((call) => call.text?.includes("hello")).length
        assert.deepStrictEqual({ status: row?.status, sent }, { status: "failed", sent: 0 })
      }),
      {
        hooked: ["leaving-pi"],
        inboxStore: (inboxStore) => ({
          ...inboxStore,
          setInboxStatus: (sessionId, ids, status, from, into, reason) =>
            status === "failed" && from === undefined
              ? Deferred.succeed(failing, undefined).pipe(
                  Effect.andThen(Deferred.await(go)),
                  Effect.andThen(inboxStore.setInboxStatus(sessionId, ids, status, from, into, reason)),
                )
              : inboxStore.setInboxStatus(sessionId, ids, status, from, into, reason),
        }),
      },
    )
  }

  test(
    "a session that cannot be resumed: each accepted message fails on its own, with its own notice",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, inboxStore } = yield* runWorking(yield* makeRepository, "agy")
      yield* writeEnd(id, "agy", { text: "status: completed" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      yield* sessions.check(id)
      yield* settled

      const undeliveredNotices = Effect.map(sqlNotices(id), (rows) =>
        rows.filter((message) => message.includes("Not delivered:")),
      )

      yield* sessions.send(id, "first")
      yield* until(undeliveredNotices, (rows) => rows.length === 1)
      yield* sessions.send(id, "second")
      const notices = yield* until(undeliveredNotices, (rows) => rows.length === 2)
      assert.deepStrictEqual(
        notices.map((message) => message.split("\n\n").at(-1)),
        ["first", "second"],
      )

      for (const message of notices) assert.include(message, "exited before the runtime reported its session id")
      assert.deepStrictEqual(yield* inboxStore.pendingInbox(id), [])
    }),
  )

  test(
    "herdr unreachable before the hand-over: the messages stay queued, no notice, and the next check delivers them, also after a failed execution",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore, inboxStore } = yield* runWorking(yield* makeRepository)
      yield* writeEnd(id, "pi", { reply: "status: completed" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      const prompts = (yield* herdr.callsTo("send")).length

      const notices = rootPending(sessionStore, inboxStore, (yield* sessionStore.getSession(id))!.projectId).pipe(
        Effect.map((rows) => rows.filter((r) => r.sender.type === "vibest")),
      )

      const held = yield* herdr.hold("state", id)
      yield* sessions.send(id, "first")
      yield* held.reached
      yield* sessions.send(id, "second")
      yield* held.release("unreachable")
      yield* until(herdr.callsTo("send"), (calls) => calls.length > prompts)
      assert.strictEqual((yield* herdr.callsTo("send")).at(-1)!.text, "first\n\nsecond")
      assert.deepStrictEqual(yield* notices, [])

      yield* writeEnd(id, "pi", { reply: "status: completed" }, 2000)
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      const again = yield* herdr.hold("state", id)
      yield* sessions.send(id, "third")
      yield* again.reached
      yield* again.release("unreachable")
      yield* until(inboxStore.pendingInbox(id), (rows) => rows.length === 1)
      yield* TestClock.withLive(Effect.sleep("50 millis"))
      assert.deepStrictEqual(
        (yield* inboxStore.pendingInbox(id)).map((r) => r.text),
        ["third"],
      )
      assert.deepStrictEqual(yield* notices, [])
      yield* sessions.check(id)
      yield* until(herdr.callsTo("send"), (calls) => calls.at(-1)?.text === "third")
      yield* settled
      assert.deepStrictEqual(yield* inboxStore.pendingInbox(id), [])

      yield* writeEnd(id, "pi", { failure: "model_not_found" }, 3000)
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "failed")
      yield* settled
      const failed = yield* herdr.hold("state", id)
      yield* sessions.send(id, "retry")
      yield* failed.reached
      yield* failed.release("unreachable")
      yield* until(inboxStore.pendingInbox(id), (rows) => rows.length === 1)
      assert.deepStrictEqual(
        (yield* inboxStore.pendingInbox(id)).map((r) => r.text),
        ["retry"],
      )
      yield* sessions.check(id)
      yield* until(herdr.callsTo("send"), (calls) => calls.at(-1)?.text === "retry")
      yield* settled
      assert.deepStrictEqual(yield* inboxStore.pendingInbox(id), [])
    }),
    { hooked: ["pi"] },
  )
  test(
    "a prompt typed while a delivery awaits the runtime, then the harness dies: the typed execution fails as an exit during it, and the queued message is not left pending",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore, inboxStore } = yield* idleSession(yield* makeRepository)
      const held = yield* herdr.hold("state", id)
      yield* sessions.send(id, "queued")
      yield* held.reached
      yield* sessions.userPrompt(id, "typed just before exit")
      const typed = yield* sessionStore.openExecution(id)
      assert.isDefined(typed)
      yield* herdr.updateAgent(id, (agent) => ({ ...agent, alive: false }))
      yield* held.release()
      yield* until(sessionStore.getSession(id), (session) => (session ? exitedAt(session) : undefined) != null)
      yield* settled
      assert.isUndefined(yield* sessionStore.openExecution(id))
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "failed")
      assert.deepStrictEqual((yield* inboxStore.pendingInbox(id)).length, 0)
    }),
    { hooked: ["pi"] },
  )

  test(
    "a refused typed message fails that batch even if another input was accepted",
    Effect.gen(function* () {
      const rt = yield* FakeRuntime
      const integration = yield* Integration.Service
      const sql = yield* SqlClient.SqlClient
      const repo = yield* makeRepository
      const { id, sessions, sessionStore, entryId } = yield* runWorking(repo, "grok")
      yield* writeEnd(id, "grok", { text: "status: completed" })
      yield* rt.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      const text = "PREHANDOFF-REFUSED"
      const held = yield* rt.hold("send", id)
      yield* sessions.send(
        id,
        text,
        { type: "session", environmentId: sessionStore.environmentId, sessionId: entryId },
        "refusal",
      )
      yield* held.reached
      const terminal = (yield* rt.terminalOf(id))!
      const direct = "DIRECT unrelated concurrent input"
      yield* rt.runtime.send(terminal, { text: direct })
      yield* integration.prompt(
        { id, harness: "grok", process: yield* sessionStore.currentProcessId(id) },
        JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: direct }),
      )
      yield* held.release("failed")
      yield* untilVirtual(sessions.inMemory, (memory) => memory.locks === 0)

      const [row] = yield* sql<{ status: string }>`SELECT status FROM inbox
        WHERE recipient_session_id = ${id} AND request_id = ${"refusal"}`.pipe(Effect.orDie)

      const notices = yield* sql<{ recipient: string }>`SELECT recipient_session_id AS recipient FROM inbox
        WHERE sender_type = 'vibest' AND instr(text, ${text}) > 0`.pipe(Effect.orDie)

      assert.equal(row?.status, "failed")
      assert.equal(notices.filter((notice) => notice.recipient === entryId).length, 1)
    }),
    { hooked: ["grok"] },
  )

  test(
    "a typed attempt that nothing picks up does not block the next send or type itself again",
    Effect.gen(function* () {
      const rt = yield* FakeRuntime
      const repo = yield* makeRepository
      const { id, sessions } = yield* runWorking(repo, "agy")
      yield* writeEnd(id, "agy", { text: "status: completed" })
      yield* rt.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      yield* Ref.set(rt.skipPromptUpdates, 1)
      yield* sessions.send(id, "FIRST AMBIGUOUS")
      yield* until(rt.callsTo("send"), (calls) => calls.some((call) => call.text === "FIRST AMBIGUOUS"))
      yield* sessions.send(id, "SECOND NEXT")
      yield* TestClock.adjust("9 seconds")
      yield* yieldToIo
      yield* until(rt.callsTo("send"), (calls) => calls.some((call) => call.text === "SECOND NEXT"))
      const writes = yield* rt.callsTo("send")
      assert.equal(writes.filter((call) => call.text === "FIRST AMBIGUOUS").length, 1)
      assert.equal(writes.filter((call) => call.keys?.includes("enter")).length, 0)
      assert.equal(writes.filter((call) => call.text === "SECOND NEXT").length, 1)
    }),
    { hooked: ["agy"] },
  )
})
