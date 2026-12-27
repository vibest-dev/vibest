import { assert } from "@effect/vitest"
import { idleSession, runInput, test } from "@vibest/cli/fakes/sessions-helpers"
import { archived } from "@vibest/core/database/rows"
import { Admission } from "@vibest/core/dispatch/admission"
import { projectOf } from "@vibest/core/fakes/directory"
import { until, untilVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { Drain } from "@vibest/core/runtime/drain"
import { Session } from "@vibest/core/session"
import { Delivery } from "@vibest/core/session/delivery"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { SessionArchiveRefused } from "@vibest/schema/session"
import { Effect, Fiber } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const here = { runtime: RUNTIME, target: { id: "test/coord" } }

const inboxStatus = (sessionId: string, content?: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    content === undefined
      ? sql<{ status: string }>`SELECT status FROM inbox WHERE recipient_session_id = ${sessionId} ORDER BY id`
      : sql<{
          status: string
        }>`SELECT status FROM inbox WHERE recipient_session_id = ${sessionId} AND text = ${content}`,
  )

test(
  "opening a terminal reserves the first message and a refused open does not deliver it",
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* FakeRuntime
    const sessions = yield* Session.Service
    const held = yield* runtime.hold("open")
    const { sessionId: id } = yield* sessions.run(yield* runInput(yield* makeRepository))
    yield* held.reached
    assert.deepStrictEqual(yield* inboxStatus(id), [{ status: "delivering" }])
    yield* held.release("failed")
    yield* until(
      sql<{ id: number }>`SELECT id FROM process WHERE session_id = ${id} AND ended_at IS NOT NULL`,
      (rows) => rows.length > 0,
    )
    assert.deepStrictEqual(yield* inboxStatus(id), [{ status: "dropped" }])
    assert.deepStrictEqual(
      yield* sql<{ started: number | null }>`SELECT started_at AS started FROM execution WHERE session_id = ${id}`,
      [{ started: null }],
    )
  }),
  { hooked: ["pi"] },
)

test(
  "a claimed batch whose write fails after the execution was closed is not delivered",
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const runtime = yield* FakeRuntime
    const { sessionStore, sessions, id } = yield* idleSession(yield* makeRepository)
    const held = yield* runtime.hold("send", id)
    yield* sessions.send(id, "not handed")
    yield* held.reached
    const execution = yield* sessionStore.openExecution(id)
    yield* sessionStore.closeExecution(id, execution!, "interrupted")
    yield* held.release("failed")
    yield* until(inboxStatus(id, "not handed"), (rows) => rows[0]?.status !== "delivering")
    assert.notStrictEqual((yield* inboxStatus(id, "not handed"))[0]?.status, "delivered")
    assert.deepStrictEqual(
      yield* sql<{ started: number | null }>`SELECT started_at AS started FROM execution
        WHERE session_id = ${id} AND id = ${execution}`,
      [{ started: null }],
    )
  }),
  { hooked: ["pi"] },
)

test(
  "an unreachable hand-over stays unconfirmed and is not work the server is still doing",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const drain = yield* Drain.Service
    const { sessions, id } = yield* idleSession(yield* makeRepository)
    const held = yield* runtime.hold("send", id)
    yield* sessions.send(id, "ambiguous")
    yield* held.reached
    yield* held.release("unreachable")
    yield* sessions.check(id)
    yield* TestClock.adjust("30 seconds")
    yield* sessions.check(id)
    assert.deepStrictEqual(yield* inboxStatus(id, "ambiguous"), [{ status: "delivering" }])
    assert.deepStrictEqual(yield* drain.pending, [])
  }),
  { hooked: ["pi"] },
)

test(
  "a refused message tells the session that sent it",
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const sessionStore = yield* SessionStore.Service
    const inboxStore = yield* InboxStore.Service
    const inbox = yield* Inbox.Service
    const { id, entryId } = yield* idleSession(yield* makeRepository)

    const item = (yield* inboxStore.sendOnce(entryId, "from child", {
      type: "session",
      environmentId: sessionStore.environmentId,
      sessionId: id,
    }))?.row

    yield* inbox.undelivered((yield* sessionStore.getSession(entryId))!, [item!], "definite refusal")
    assert.deepStrictEqual(
      yield* sql<{ sessionId: string }>`SELECT recipient_session_id AS sessionId FROM inbox
        WHERE sender_type = 'vibest' AND instr(text, 'definite refusal') > 0`,
      [{ sessionId: id }],
    )
  }),
  { hooked: ["pi"] },
)

test(
  "archive refuses a session that has not launched and lists its task; --yes ends the task dropped without a notice",
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const sessions = yield* Session.Service
    const runtime = yield* FakeRuntime
    const input = yield* runInput(yield* makeRepository)
    yield* runtime.seedAgent("test/coord")
    yield* (yield* Admission.Service).configure([{ max: 1 }])
    const second = yield* sessions.run(input)
    yield* until((yield* SessionStore.Service).waitQueue(second.sessionId), (ids) => ids.length === 1)
    const refused = yield* Effect.flip(sessions.archive(second.sessionId))
    assert.instanceOf(refused, SessionArchiveRefused)
    assert.lengthOf(refused.queued, 1)
    yield* sessions.archive(second.sessionId, { yes: true })

    const task = yield* sql<{ status: string }>`SELECT i.status AS status FROM inbox i
      JOIN session s ON s.id = i.recipient_session_id AND s.message_id = i.id WHERE s.id = ${second.sessionId}`

    assert.deepStrictEqual(task, [{ status: "dropped" }])
    assert.isFalse(
      (yield* sql<{ id: number }>`SELECT id FROM inbox
          WHERE recipient_session_id = ${second.sessionId} AND status IN ('pending', 'delivering')`).length > 0,
    )
    assert.deepStrictEqual(
      yield* sql`SELECT id FROM inbox WHERE sender_type = 'vibest' AND instr(text, 'was not delivered') > 0`,
      [],
    )
  }),
  { hooked: ["pi"] },
)

test(
  "the integration reporting that this execution's input started is what delivers a taken batch",
  Effect.gen(function* () {
    const inboxStore = yield* InboxStore.Service
    const inbox = yield* Inbox.Service
    const integration = yield* Integration.Service
    const { entryId } = yield* idleSession(yield* makeRepository)
    yield* inboxStore.sendOnce(entryId, "hello", { type: "user" })
    const taken = yield* inbox.take(entryId, undefined)
    assert.deepStrictEqual(yield* inboxStatus(entryId, "hello"), [{ status: "delivering" }])
    yield* integration.prompt(
      { id: entryId, harness: "pulling-pi" },
      JSON.stringify({ type: "accepted", messageIds: taken!.messageIds }),
    )
    assert.deepStrictEqual(yield* inboxStatus(entryId, "hello"), [{ status: "delivered" }])
  }),
  { hooked: ["pi", "pulling-pi"] },
)

test(
  "an unrelated prompt does not deliver a taken batch, and the batch report does",
  Effect.gen(function* () {
    const inboxStore = yield* InboxStore.Service
    const inbox = yield* Inbox.Service
    const integration = yield* Integration.Service
    const { entryId } = yield* idleSession(yield* makeRepository)
    yield* inboxStore.sendOnce(entryId, "one", { type: "user" })
    yield* inboxStore.sendOnce(entryId, "two", { type: "user" })
    const taken = yield* inbox.take(entryId, undefined)
    yield* (yield* Delivery.Service).userPrompt(entryId, "an unrelated typed question")
    assert.deepStrictEqual(yield* inboxStatus(entryId, "one"), [{ status: "delivering" }])
    assert.deepStrictEqual(yield* inboxStatus(entryId, "two"), [{ status: "delivering" }])
    yield* integration.prompt(
      { id: entryId, harness: "pulling-pi" },
      JSON.stringify({ type: "accepted", messageIds: taken!.messageIds }),
    )
    assert.deepStrictEqual(yield* inboxStatus(entryId, "one"), [{ status: "delivered" }])
    assert.deepStrictEqual(yield* inboxStatus(entryId, "two"), [{ status: "delivered" }])
  }),
  { hooked: ["pi", "pulling-pi"] },
)

test(
  "a terminal that is already working is not given the launch input",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const sessionStore = yield* SessionStore.Service
    const sessions = yield* Session.Service
    const repo = yield* makeRepository
    yield* runtime.seedAgent("test/coord")
    yield* runtime.updateAgent("test/coord", (agent) => ({ ...agent, status: "working" }))

    const started = yield* sessionStore.startRoot(yield* projectOf(repo), "pi", here, {
      agent: "general",
      firstInput: "bootstrap",
    })

    yield* sessions.check(started.sessionId)
    assert.deepStrictEqual(yield* runtime.callsTo("open"), [])
    assert.deepStrictEqual(yield* runtime.callsTo("send"), [])
    assert.notStrictEqual((yield* inboxStatus(started.sessionId))[0]?.status, "delivered")
  }),
  { hooked: ["pi"] },
)

test(
  "a text write with no pickup is not typed again",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const { id, sessions } = yield* idleSession(yield* makeRepository)
    yield* runtime.updateAgent(id, (agent) => ({ ...agent, registerPrompt: false }))
    yield* sessions.send(id, "possible handoff")
    yield* until(runtime.callsTo("send"), (calls) => calls.some((call) => call.text === "possible handoff"))

    for (let i = 0; i < 4; i++) yield* TestClock.adjust("9 seconds")
    const texts = (yield* runtime.callsTo("send")).filter((call) => call.text === "possible handoff")
    assert.lengthOf(texts, 1)
    assert.deepStrictEqual(yield* inboxStatus(id, "possible handoff"), [{ status: "delivering" }])
  }),
  { hooked: ["pi"] },
)

test(
  "an unrelated prompt while a typed write is held does not deliver that batch",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const { id, sessions } = yield* idleSession(yield* makeRepository)
    yield* runtime.updateAgent(id, (agent) => ({ ...agent, registerPrompt: false }))
    const held = yield* runtime.hold("send", id)
    yield* sessions.send(id, "bound batch")
    yield* held.reached
    yield* (yield* Delivery.Service).userPrompt(id, "an unrelated typed question")
    yield* runtime.updateAgent(id, (agent) => ({ ...agent, status: "working", seq: agent.seq + 1 }))
    yield* held.release()

    for (let i = 0; i < 4; i++) yield* TestClock.adjust("9 seconds")
    assert.deepStrictEqual(yield* inboxStatus(id, "bound batch"), [{ status: "delivering" }])
  }),
  { hooked: ["pi"] },
)

test(
  "a successful write after the execution was interrupted is not a handoff",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const { sessionStore, id, sessions } = yield* idleSession(yield* makeRepository)
    yield* runtime.updateAgent(id, (agent) => ({ ...agent, registerPrompt: false }))
    const held = yield* runtime.hold("send", id)
    yield* sessions.send(id, "bound batch")
    yield* held.reached
    const execution = yield* sessionStore.openExecution(id)
    yield* sessionStore.closeExecution(id, execution!, "interrupted")
    yield* held.release()

    for (let i = 0; i < 2; i++) yield* TestClock.adjust("9 seconds")
    assert.deepStrictEqual(yield* inboxStatus(id, "bound batch"), [{ status: "delivering" }])
  }),
  { hooked: ["pi"] },
)

test(
  "archive of a subagent still working on its first task needs no --yes and tells its creator nothing was undelivered",
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const sessionStore = yield* SessionStore.Service
    yield* (yield* FakeRuntime).seedAgent("test/coord")
    const { sessionId: id } = yield* sessions.run(yield* runInput(yield* makeRepository))
    yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
    assert.deepStrictEqual(yield* inboxStatus(id), [{ status: "delivering" }])
    const archiving = yield* Effect.forkChild(sessions.archive(id))

    yield* untilVirtual(
      Effect.sync(() => archiving.pollUnsafe()),
      (exit) => exit !== undefined,
      "5 seconds",
    )
    yield* Fiber.join(archiving)
    assert.isTrue(archived((yield* sessionStore.getSession(id))!))
    assert.deepStrictEqual(
      yield* (yield* SqlClient.SqlClient)`SELECT id FROM inbox WHERE sender_type = 'vibest'
        AND instr(text, 'was not delivered') > 0`,
      [],
    )
  }),
  { promptsIgnored: true },
)

test(
  "archiving a completed subagent does not drop its initial delegation or notify its creator",
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const { id, entryId, sessions } = yield* idleSession(yield* makeRepository)
    assert.deepStrictEqual(yield* inboxStatus(id), [{ status: "delivered" }])
    yield* sessions.archive(id)

    const dropped = yield* sql<{ type: string }>`SELECT type FROM event
      WHERE aggregate_id = ${id} AND type = 'session.inbox.dropped.1'`

    assert.deepStrictEqual(dropped, [])

    const notices = yield* sql<{ content: string }>`SELECT text AS content FROM inbox
      WHERE recipient_session_id = ${entryId} AND sender_type = 'vibest'
        AND instr(text, 'was not delivered: it was archived') > 0`

    assert.deepStrictEqual(notices, [])
  }),
  { hooked: ["pi"] },
)

test(
  "a message left pending by a stop does not start the session again; one sent after the stop does",
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const { id, sessions, sessionStore } = yield* idleSession(yield* makeRepository)
    assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)

    const [stopped] = yield* sql<{ at: number }>`SELECT ended_at AS at FROM process WHERE session_id = ${id}
      AND end_reason = 'stopped'`

    yield* sql`INSERT INTO inbox (recipient_session_id, id, sender_type, source_environment_id, text, status, enqueued_at)
      VALUES (${id}, 99, 'user', ${sessionStore.environmentId}, 'before the stop', 'pending', ${stopped!.at - 1})`
    assert.deepStrictEqual(yield* sessionStore.waitQueue(id), [])
    yield* sql`DELETE FROM inbox WHERE recipient_session_id = ${id} AND id = 99`
    yield* TestClock.adjust("1 millis")
    yield* sessions.send(id, "after the stop")
    yield* until(sessionStore.getSession(id), (s) => s?.process?.endReason == null && (s?.process?.id ?? 0) > 1)
  }),
  { hooked: ["pi"] },
)

test(
  "a message sent in the same millisecond as the stop, after it, starts the session again",
  Effect.gen(function* () {
    const { id, sessions, sessionStore } = yield* idleSession(yield* makeRepository)
    assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)
    yield* sessions.send(id, "right after the stop")
    yield* until(sessionStore.getSession(id), (s) => s?.process?.endReason == null && (s?.process?.id ?? 0) > 1)
  }),
  { hooked: ["pi"] },
)
