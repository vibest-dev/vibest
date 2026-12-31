import { assert, describe } from "@effect/vitest"
import {
  harnessOf,
  inboxWithStatus,
  runInput,
  runWorking,
  sqlNotices,
  test,
  limited,
} from "@vibest/cli/fakes/sessions-helpers"
import { GoOn } from "@vibest/core/automation"
import { AutomationService } from "@vibest/core/automation/service"
import { harnessIdOf, exitedAt, executionStateOf, terminalOf } from "@vibest/core/database/rows"
import { AGY, CLAUDE, PI, PULLING_CLAUDE, PULLING_PI } from "@vibest/core/fakes/harnesses"
import { processEnds, settled, until, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { Subscriptions } from "@vibest/core/harness/subscriptions"
import { Inbox } from "@vibest/core/inbox"
import { Session } from "@vibest/core/session"
import { unwrapped } from "@vibest/core/session/replies"
import { Sends } from "@vibest/core/session/sends"
import { SessionStore } from "@vibest/core/session/store"
import { agy, claude } from "@vibest/plugin-harnesses"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import type { SessionId } from "@vibest/schema/id"
import { Effect, Fiber, FileSystem, HashMap, Ref } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const exitedSession = Effect.gen(function* () {
  const herdr = yield* FakeRuntime
  const repo = yield* makeRepository
  const { id, sessions, sessionStore, entryId } = yield* runWorking(repo, PULLING_PI.id)
  yield* writeEnd(id, PULLING_PI.id, { reply: "done", executionId: (yield* sessionStore.openExecution(id))! })
  yield* sessionStore.noteConversation(id, "conversation-1")
  yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
  yield* sessions.check(id)
  yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)

  const sendFrom = (sender: SessionId, text: string) =>
    sessions.send(id, text, { type: "session", environmentId: sessionStore.environmentId, sessionId: sender })

  return { id, repo, herdr, sessions, sessionStore, entryId, sendFrom }
})

const noticesWith = (text: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ recipient: string; text: string }>`SELECT recipient_session_id AS recipient, text FROM inbox
      WHERE sender_type = 'vibest' AND instr(text, ${text}) > 0`.pipe(Effect.orDie),
  )

describe.concurrent("Session", () => {
  test(
    "a usage limit when the first terminal opens fails the launch naming the limit and starts nothing else",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const opening = yield* herdr.hold("open")
      const { sessionId: id } = yield* (yield* Session.Service).run(yield* runInput(yield* makeRepository))
      yield* opening.reached
      yield* opening.release("rate_limit: usage limit reached")
      yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)
      assert.include(
        (yield* sqlNotices(id)).at(-1),
        "failed to start pi: rate_limit: usage limit reached (no reset time reported)",
      )
      assert.lengthOf(yield* herdr.callsTo("open"), 1)

      const ended = yield* (yield* SqlClient.SqlClient)<{ data: string }>`SELECT data FROM event
        WHERE aggregate_id = ${id} AND type = 'session.execution.failed.1'`.pipe(Effect.orDie)

      assert.deepStrictEqual(
        ended.map((e) => JSON.parse(e.data).failure),
        [{ message: "rate_limit: usage limit reached", kind: "limit" }],
      )
    }),
  )

  test(
    "a terminal that fails to open after the first execution opened closes that execution as not started, not failed",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const opening = yield* herdr.hold("open")
      const { sessionId: id } = yield* (yield* Session.Service).run(yield* runInput(yield* makeRepository))
      yield* opening.reached
      yield* opening.release("failed")
      const row = yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)
      assert.strictEqual(executionStateOf(row!), "not_started")
    }),
  )

  test(
    "a failed resume fails the handed and waiting messages together, with one start and one notice to the creator who sent them",
    Effect.gen(function* () {
      const { id, herdr, entryId, sendFrom } = yield* exitedSession
      yield* Ref.set(herdr.onStarted, () => Effect.void)
      const before = (yield* sqlNotices(id)).length
      const opening = yield* herdr.hold("open")
      const messages = Array.from({ length: 12 }, (_, i) => `RESUME-ME-${i + 1}`)
      yield* sendFrom(entryId, messages[0]!)
      yield* opening.reached

      for (const message of messages.slice(1)) yield* sendFrom(entryId, message)
      yield* opening.release()
      yield* untilVirtual(processEnds(id), (ends) => ends.length === 2, "5 seconds")
      assert.deepStrictEqual(yield* processEnds(id), ["exited", "launch_failed"])
      assert.deepStrictEqual(
        (yield* inboxWithStatus(id, "failed")).map((row) => unwrapped(row.text)),
        messages,
      )
      const told = yield* noticesWith("RESUME-ME")
      assert.deepStrictEqual(
        told.map((notice) => notice.recipient),
        [entryId],
      )
      assert.include(told[0]!.text, "did not become ready")

      for (const message of messages) assert.include(told[0]!.text, message)
      assert.lengthOf(yield* sqlNotices(id), before + 1)
    }),
    { harnesses: [PI, PULLING_PI] },
  )

  test(
    "a resume whose harness exits before it takes its messages fails them: the session's creator gets one notice with the exit and its own message, another sender gets its message back",
    Effect.gen(function* () {
      const { id, repo, herdr, sessions, sessionStore, entryId, sendFrom } = yield* exitedSession
      const { sessionId: other } = yield* sessions.run(yield* runInput(repo))
      yield* until(sessionStore.getSession(other), (row) => (row?.process?.placedAt ?? null) !== null)
      yield* settled
      yield* Ref.set(herdr.onStarted, () => Effect.void)
      const before = (yield* sqlNotices(id)).length
      const opening = yield* herdr.hold("open")
      yield* sendFrom(other, "FROM-OTHER")
      yield* opening.reached
      yield* sendFrom(entryId, "FROM-CREATOR")
      yield* opening.release()

      const resumed = yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.placedAt ?? null) !== null && exitedAt(row!) === null,
      )

      const terminal = terminalOf(resumed!)!.target["id"]!
      yield* until(herdr.callsTo("process"), (calls) => calls.some((call) => call.terminal === terminal))
      yield* herdr.updateAgent(terminal, (a) => ({ ...a, alive: false }))
      yield* herdr.events.publish({ type: "exited", terminal: { id: terminal } })
      yield* until(processEnds(id), (ends) => ends.length === 2)
      assert.deepStrictEqual(yield* processEnds(id), ["exited", "exited"])
      assert.deepStrictEqual(
        (yield* inboxWithStatus(id, "failed")).map((row) => unwrapped(row.text)),
        ["FROM-OTHER", "FROM-CREATOR"],
      )
      const toOther = yield* noticesWith("FROM-OTHER")
      assert.deepStrictEqual(
        toOther.map((notice) => notice.recipient),
        [other],
      )
      assert.include(toOther[0]!.text, "was not delivered: it exited")
      const toCreator = yield* noticesWith("FROM-CREATOR")
      assert.deepStrictEqual(
        toCreator.map((notice) => notice.recipient),
        [entryId],
      )
      assert.include(toCreator[0]!.text, "exited before it started working")
      assert.lengthOf(yield* sqlNotices(id), before + 1)
    }),
    { harnesses: [PI, PULLING_PI] },
  )

  test(
    "a usage limit at execution end fails the execution with its reset time, tells the creator once and leaves the agent running",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sql = yield* SqlClient.SqlClient
      const resetTime = Date.parse("2099-01-01T00:00:00.000Z")
      const { id, row: started, sessions, sessionStore } = yield* runWorking(yield* makeRepository, "agy")
      const pane = (yield* herdr.agent(id))!.terminal
      yield* (yield* Subscriptions.Service).report({
        harness: "agy",
        limits: [{ window: "5h", percent: 100, status: "limited", resetAt: resetTime }],
      })
      yield* herdr.endExecution(id)
      yield* (yield* Integration.Service).executionEnd(
        { id, harness: "agy", process: started.process?.id },
        JSON.stringify({ hookEventName: "Stop", error: "rate_limit" }),
      )
      yield* sessions.check(id)
      const row = (yield* sessionStore.getSession(id))!
      assert.strictEqual(harnessIdOf(row), "agy")
      assert.strictEqual(executionStateOf(row), "failed")
      assert.isNull(exitedAt(row))
      assert.isTrue(HashMap.has(yield* herdr.panes, pane))
      assert.deepStrictEqual(yield* herdr.callsTo("close"), [])
      assert.deepStrictEqual(
        (yield* herdr.callsTo("open")).map((call) => harnessOf(call.argv)),
        ["agy"],
      )

      const ended = yield* sql<{ data: string }>`SELECT data FROM event
        WHERE aggregate_id = ${id} AND type = 'session.execution.failed.1'`.pipe(Effect.orDie)

      assert.deepStrictEqual(
        ended.map((e) => JSON.parse(e.data).failure),
        [{ message: "rate_limit", kind: "limit", resetAt: resetTime }],
      )
      const notices = yield* sqlNotices(id)
      assert.lengthOf(notices, 1)
      assert.include(
        notices[0]!,
        `(agy) hit a usage limit: rate_limit (5h exhausted; resets ${new Date(resetTime).toISOString()})`,
      )
    }),
  )

  test(
    "a harness that reports its usage windows with the execution end has them listed, and its limit names the last reset",
    Effect.gen(function* () {
      const { id, row: started, sessions } = yield* runWorking(yield* makeRepository, "claude")
      yield* (yield* Integration.Service).executionEnd(
        { id, harness: "claude", process: started.process?.id },
        JSON.stringify({
          type: "execution.end",
          reply: "I start with the first page.",
          failure: "usage limit reached",
          rateLimits: [
            { kind: "five_hour", percentUsed: 100, resetsAt: "2099-01-01T00:00:00Z" },
            { kind: "seven_day", percentUsed: 100, resetsAt: "2099-01-03T00:00:00Z" },
          ],
        }),
      )
      assert.deepInclude((yield* sessions.get(id)).execution, { outcome: "failed", summary: "usage limit reached" })
      assert.include(
        (yield* sqlNotices(id)).at(-1),
        "(claude) hit a usage limit: usage limit reached (5h, 7d exhausted; resets 2099-01-03T00:00:00.000Z)",
      )
      assert.deepStrictEqual(
        (yield* (yield* Subscriptions.Service).list).map((row) => [
          row.harness,
          row.limits.map((limit) => limit.window),
        ]),
        [["claude", ["5h", "7d"]]],
      )
    }),
    { harnesses: [{ ...CLAUDE, executionEnd: claude.executionEnd! }] },
  )

  test(
    "Claude's sentence alone, with no usage report, has the agent go on at the reset it names",
    Effect.gen(function* () {
      const { id, row: started } = yield* runWorking(yield* makeRepository, "claude")
      yield* (yield* Integration.Service).executionEnd(
        { id, harness: "claude", process: started.process?.id },
        JSON.stringify({
          type: "execution.end",
          reply: "",
          failure: "You've hit your limit · resets 5am (Asia/Shanghai)",
        }),
      )
      const automations = yield* AutomationService.Service
      yield* until(automations.list(), (all) => all.length > 0)
      assert.deepStrictEqual(
        (yield* automations.list()).map((each) => [each.status, each.nextDueAt]),
        [["active", Date.parse("1970-01-01T21:01:00Z")]],
      )
      assert.include((yield* sqlNotices(id)).at(-1), "It goes on by itself then.")
    }),
    { harnesses: [{ ...CLAUDE, executionEnd: claude.executionEnd! }] },
  )

  test(
    "abort and model_not_found stay failures, also when the text after the code names a usage limit, and a missing end hook leaves the execution open while the subscription is limited",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const aborted = yield* runWorking(repo)
      const missing = yield* runWorking(repo)
      const lost = yield* runWorking(repo)
      yield* (yield* Subscriptions.Service).report({ harness: "pi", limits: [limited] })

      const fail = (
        id: typeof aborted.id,
        sessions: typeof aborted.sessions,
        sessionStore: typeof aborted.sessionStore,
        error: string,
      ) =>
        Effect.gen(function* () {
          yield* writeEnd(id, "pi", { failure: error })
          yield* herdr.endExecution(id)
          yield* sessions.check(id)
          const row = (yield* sessionStore.getSession(id))!
          assert.strictEqual(harnessIdOf(row), "pi")
          assert.strictEqual(executionStateOf(row), "failed")
          const notice = (yield* sqlNotices(id)).at(-1)
          assert.include(notice, error)
          assert.notInclude(notice, "usage limit:")
        })

      yield* fail(aborted.id, aborted.sessions, aborted.sessionStore, "aborted")
      yield* fail(
        missing.id,
        missing.sessions,
        missing.sessionStore,
        "model_not_found: no model on a plan without usage limits",
      )
      yield* herdr.endExecution(lost.id)
      yield* lost.sessions.check(lost.id)
      assert.strictEqual(executionStateOf((yield* lost.sessionStore.getSession(lost.id))!), "open")
      yield* TestClock.adjust("11 seconds")
      yield* lost.sessions.check(lost.id)
      const row = (yield* lost.sessionStore.getSession(lost.id))!
      assert.strictEqual(harnessIdOf(row), "pi")
      assert.strictEqual(executionStateOf(row), "open")
      assert.deepStrictEqual(
        (yield* herdr.callsTo("open")).map((call) => harnessOf(call.argv)),
        ["pi", "pi", "pi"],
      )
    }),
  )

  test(
    "after a usage limit with a known reset, nothing is typed, the failed-turn notice is skipped, and waiting messages go in with the continuation",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const integration = yield* Integration.Service
      const automations = yield* AutomationService.Service

      const {
        id,
        row: started,
        sessions,
        sessionStore,
        inboxStore,
        entryId,
      } = yield* runWorking(yield* makeRepository, "agy")

      const who = { id, harness: "agy", process: started.process?.id }
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* settled

      yield* sessions.send(id, "check CI run", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: id,
      })
      yield* until(herdr.callsTo("send"), (calls) => calls.some((call) => call.text?.includes("check CI run")))
      yield* settled
      const sendsBeforeLimit = (yield* herdr.callsTo("send")).length

      yield* integration.executionEnd(
        who,
        JSON.stringify({
          hookEventName: "Stop",
          error: "RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 10m.",
        }),
      )
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* until(automations.list(), (all) => all.length === 1)
      yield* settled

      assert.lengthOf(yield* herdr.callsTo("send"), sendsBeforeLimit)
      assert.deepStrictEqual(yield* noticesWith("before replying"), [])
      assert.include((yield* sqlNotices(id)).at(-1), "It goes on by itself then.")

      yield* sessions.send(id, "also check foo", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: entryId,
      })
      yield* TestClock.adjust("5 minutes")
      yield* sessions.check(id)
      yield* settled
      assert.lengthOf(yield* herdr.callsTo("send"), sendsBeforeLimit)
      assert.deepStrictEqual(
        (yield* inboxStore.pendingInbox(id)).map((row) => unwrapped(row.text)),
        ["also check foo"],
      )

      yield* TestClock.adjust("6 minutes")
      const afterReset = yield* until(herdr.callsTo("send"), (calls) => calls.length > sendsBeforeLimit)
      assert.lengthOf(afterReset, sendsBeforeLimit + 1)
      assert.include(afterReset.at(-1)!.text!, "also check foo")
      assert.include(afterReset.at(-1)!.text!, GoOn.PROMPT)
    }),
    { harnesses: [{ ...AGY, executionEnd: agy(FileSystem.makeNoop({})).executionEnd! }] },
  )

  test(
    "a person writing in the terminal during a usage-limit wait starts their turn right away, drops the continuation, and releases waiting messages afterwards",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const integration = yield* Integration.Service
      const automations = yield* AutomationService.Service
      const { id, row: started, sessions, sessionStore, entryId } = yield* runWorking(yield* makeRepository, "agy")
      const who = { id, harness: "agy", process: started.process?.id }
      yield* integration.executionEnd(
        who,
        JSON.stringify({
          hookEventName: "Stop",
          error: "RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 10m.",
        }),
      )
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* until(automations.list(), (all) => all.length === 1)
      yield* settled
      const sendsBefore = (yield* herdr.callsTo("send")).length

      yield* sessions.send(id, "waiting report", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: entryId,
      })
      yield* settled
      assert.lengthOf(yield* herdr.callsTo("send"), sendsBefore)

      const startedByPerson = yield* integration.prompt(
        who,
        JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }),
      )

      assert.isDefined(startedByPerson?.executionId)
      yield* until(automations.list(), (all) => all.length === 0)

      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      const after = yield* until(herdr.callsTo("send"), (calls) => calls.length > sendsBefore)
      assert.include(after.at(-1)!.text!, "waiting report")
    }),
    { harnesses: [{ ...AGY, executionEnd: agy(FileSystem.makeNoop({})).executionEnd! }] },
  )

  test(
    "a pulling harness also holds messages during a usage-limit wait and takes them together with the continuation at the reset",
    Effect.gen(function* () {
      const integration = yield* Integration.Service
      const automations = yield* AutomationService.Service
      const inbox = yield* Inbox.Service

      const {
        id,
        row: started,
        sessions,
        sessionStore,
        entryId,
      } = yield* runWorking(yield* makeRepository, PULLING_CLAUDE.id)

      const who = { id, harness: PULLING_CLAUDE.id, process: started.process?.id }
      yield* integration.executionEnd(
        who,
        JSON.stringify({
          type: "execution.end",
          reply: "",
          failure: "You've hit your limit · resets 5am (Asia/Shanghai)",
        }),
      )
      yield* until(automations.list(), (all) => all.length === 1)

      yield* sessions.send(id, "also check bar", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: entryId,
      })
      const waiting = yield* Effect.forkChild(inbox.wait(id, started.process?.id))
      yield* TestClock.adjust("1 second")
      assert.isUndefined(waiting.pollUnsafe())
      yield* Fiber.interrupt(waiting)
      assert.isUndefined(yield* inbox.take(id, started.process?.id))

      const waitAt = (yield* automations.list())[0]!.nextDueAt!
      yield* TestClock.adjust(`${waitAt - 1000} millis`)
      yield* until(automations.list(), (all) => all[0]?.status === "done")
      assert.strictEqual(yield* inbox.wait(id, started.process?.id), "ready")
      const taken = (yield* inbox.take(id, started.process?.id))!
      assert.include(taken.content, "also check bar")
      assert.include(taken.content, GoOn.PROMPT)
    }),
    { harnesses: [PI, { ...PULLING_CLAUDE, executionEnd: claude.executionEnd! }] },
  )

  test(
    "Send now (changing a person's waiting message to a steer) delivers before the reset on typed delivery without another send, while keeping blocked menus and agent steers held",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const integration = yield* Integration.Service
      const automations = yield* AutomationService.Service
      const sends = yield* Sends.Service

      const {
        id,
        row: started,
        sessions,
        sessionStore,
        inboxStore,
        entryId,
      } = yield* runWorking(yield* makeRepository, "agy")

      const who = { id, harness: "agy", process: started.process?.id }
      yield* integration.executionEnd(
        who,
        JSON.stringify({
          hookEventName: "Stop",
          error: "RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 10m.",
        }),
      )
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* until(automations.list(), (all) => all.length === 1)
      yield* settled
      const sendsBefore = (yield* herdr.callsTo("send")).length

      yield* herdr.updateAgent(id, (agent) => ({ ...agent, status: "blocked" }))
      yield* sessions.check(id)

      yield* sessions.send(
        id,
        "agent steer",
        {
          type: "session",
          environmentId: sessionStore.environmentId,
          sessionId: entryId,
        },
        undefined,
        "steer",
      )
      yield* sessions.send(id, "ordinary waiting")
      yield* sessions.send(id, "I bought credits")
      yield* settled
      assert.lengthOf(yield* herdr.callsTo("send"), sendsBefore)

      const pending = yield* inboxStore.pendingInbox(id)
      const sendNow = pending.find((row) => row.text === "I bought credits")!
      yield* sends.update(id, sendNow.id, "steer")
      yield* settled
      assert.lengthOf(yield* herdr.callsTo("send"), sendsBefore)

      yield* herdr.updateAgent(id, (agent) => ({ ...agent, status: "idle" }))
      yield* sessions.check(id)
      const typedAfterUnblock = yield* until(herdr.callsTo("send"), (calls) => calls.length > sendsBefore)
      assert.strictEqual(typedAfterUnblock.at(-1)!.text, "I bought credits")

      yield* integration.executionEnd(
        who,
        JSON.stringify({
          hookEventName: "Stop",
          error: "RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 10m.",
        }),
      )
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      const sendsBeforeDirect = (yield* herdr.callsTo("send")).length

      yield* sessions.send(id, "try again now")
      yield* settled
      assert.lengthOf(yield* herdr.callsTo("send"), sendsBeforeDirect)

      const retryRow = (yield* inboxStore.pendingInbox(id)).find((row) => row.text === "try again now")!
      yield* sends.update(id, retryRow.id, "steer")
      const typedDirect = yield* until(herdr.callsTo("send"), (calls) => calls.length > sendsBeforeDirect)
      assert.strictEqual(typedDirect.at(-1)!.text, "try again now")
      assert.isFalse(typedDirect.at(-1)!.text!.includes("agent steer"))
      assert.isFalse(typedDirect.at(-1)!.text!.includes("ordinary waiting"))
    }),
    { harnesses: [{ ...AGY, executionEnd: agy(FileSystem.makeNoop({})).executionEnd! }] },
  )

  test(
    "Send now (changing a person's waiting message to a steer) wakes a pulling harness and delivers before the reset without another send",
    Effect.gen(function* () {
      const integration = yield* Integration.Service
      const automations = yield* AutomationService.Service
      const inbox = yield* Inbox.Service
      const sends = yield* Sends.Service

      const {
        id,
        row: started,
        sessions,
        sessionStore,
        inboxStore,
        entryId,
      } = yield* runWorking(yield* makeRepository, PULLING_CLAUDE.id)

      const who = { id, harness: PULLING_CLAUDE.id, process: started.process?.id }
      yield* integration.executionEnd(
        who,
        JSON.stringify({
          type: "execution.end",
          reply: "",
          failure: "You've hit your limit · resets 5am (Asia/Shanghai)",
        }),
      )
      yield* until(automations.list(), (all) => all.length === 1)

      yield* sessions.send(
        id,
        "agent steer",
        {
          type: "session",
          environmentId: sessionStore.environmentId,
          sessionId: entryId,
        },
        undefined,
        "steer",
      )
      yield* sessions.send(id, "ordinary waiting")
      yield* sessions.send(id, "I bought credits")

      const waiting = yield* Effect.forkChild(inbox.wait(id, started.process?.id))
      yield* TestClock.adjust("1 second")
      assert.isUndefined(waiting.pollUnsafe())

      const sendNow = (yield* inboxStore.pendingInbox(id)).find((row) => row.text === "I bought credits")!
      yield* sends.update(id, sendNow.id, "steer")
      assert.strictEqual(yield* Fiber.join(waiting), "ready")

      const taken = (yield* inbox.take(id, started.process?.id))!
      assert.deepStrictEqual(taken.messageIds, [sendNow.id])
      assert.strictEqual(taken.content, "I bought credits")
      assert.isUndefined(yield* inbox.take(id, started.process?.id))
      assert.deepStrictEqual(
        (yield* inboxStore.pendingInbox(id)).map((row) => unwrapped(row.text)),
        ["agent steer", "ordinary waiting"],
      )
    }),
    { harnesses: [PI, { ...PULLING_CLAUDE, executionEnd: claude.executionEnd! }] },
  )

  test(
    "when no reset time is known on a usage limit, the failed-turn notice and immediate delivery stay as before",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const integration = yield* Integration.Service
      const { id, row: started, sessions, sessionStore } = yield* runWorking(yield* makeRepository, "agy")
      const who = { id, harness: "agy", process: started.process?.id }
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* settled

      yield* sessions.send(id, "self work", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: id,
      })
      yield* until(herdr.callsTo("send"), (calls) => calls.some((call) => call.text?.includes("self work")))
      yield* settled

      yield* integration.executionEnd(
        who,
        JSON.stringify({
          hookEventName: "Stop",
          error: "RESOURCE_EXHAUSTED (code 429): Individual quota reached.",
        }),
      )
      yield* herdr.endExecution(id)
      yield* sessions.check(id)

      const notices = yield* until(noticesWith("before replying"), (rows) => rows.length === 1)
      assert.strictEqual(notices[0]!.recipient, id)
      yield* until(herdr.callsTo("send"), (calls) => calls.some((call) => call.text?.includes("before replying")))
    }),
    { harnesses: [{ ...AGY, executionEnd: agy(FileSystem.makeNoop({})).executionEnd! }] },
  )
})
