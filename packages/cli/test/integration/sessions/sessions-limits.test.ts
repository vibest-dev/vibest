import { assert, describe } from "@effect/vitest"
import { harnessOf, runInput, runWorking, sqlNotices, test, limited } from "@vibest/cli/fakes/sessions-helpers"
import { harnessIdOf, exitedAt, executionStateOf } from "@vibest/core/database/rows"
import { PI, PULLING_PI } from "@vibest/core/fakes/harnesses"
import { processEnds, until, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { Subscriptions } from "@vibest/core/harness/subscriptions"
import { InboxStore } from "@vibest/core/inbox/store"
import { Session } from "@vibest/core/session"
import { unwrapped } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Effect, HashMap, Ref } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

describe.concurrent("Session", () => {
  test(
    "a usage limit when the first terminal opens fails the launch naming the limit and starts nothing else",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const inboxStore = yield* InboxStore.Service
      const opening = yield* herdr.hold("open")
      const { sessionId: id } = yield* (yield* Session.Service).run(yield* runInput(yield* makeRepository))
      yield* opening.reached
      yield* opening.release("rate_limit: usage limit reached")
      yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)
      assert.include(
        (yield* inboxStore.latestInbox(id, "notice"))!.text,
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
        inboxStore: typeof aborted.inboxStore,
        error: string,
      ) =>
        Effect.gen(function* () {
          yield* writeEnd(id, "pi", { failure: error })
          yield* herdr.endExecution(id)
          yield* sessions.check(id)
          const row = (yield* sessionStore.getSession(id))!
          assert.strictEqual(harnessIdOf(row), "pi")
          assert.strictEqual(executionStateOf(row), "failed")
          const result = yield* inboxStore.latestInbox(id, "notice")
          assert.include(result!.text, error)
          assert.notInclude(result!.text, "usage limit:")
        })

      yield* fail(aborted.id, aborted.sessions, aborted.sessionStore, aborted.inboxStore, "aborted")
      yield* fail(
        missing.id,
        missing.sessions,
        missing.sessionStore,
        missing.inboxStore,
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
})
