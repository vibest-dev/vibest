import { assert, describe } from "@effect/vitest"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { projectOf } from "@vibest/testkit/directory"
import { FakeProcesses } from "@vibest/testkit/fake-processes"
import { FakeRuntime } from "@vibest/testkit/fake-runtime"
import { HARNESSES, PULLING_PI } from "@vibest/testkit/harnesses"
import { until } from "@vibest/testkit/observe"
import { makeRepository, restartSessions } from "@vibest/testkit/session"
import { runInput, test as plainTest } from "@vibest/testkit/sessions-helpers"
import { Effect, Fiber, FileSystem, Ref } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

import { KIND as RUNTIME } from "../../runtime-herdr/src/terminal-runtime.ts"

const test: typeof plainTest = (name, program, options) =>
  plainTest(name, program, { ...options, harnesses: [...HARNESSES, PULLING_PI] })

const entryAsked = Effect.gen(function* () {
  const herdr = yield* FakeRuntime
  const sessions = yield* Session.Service
  const sessionStore = yield* SessionStore.Service
  const inboxStore = yield* InboxStore.Service
  const repo = yield* makeRepository

  const entry = yield* sessionStore.startRoot(
    yield* projectOf(repo),
    "pulling-pi",
    false,
    {
      runtime: RUNTIME,
      target: { id: "test/coord" },
    },
    { agent: "coordinator" },
  )

  yield* herdr.seedAgent("test/coord")
  const { id } = yield* sessions.run(yield* runInput(repo))
  yield* until(sessionStore.getSession(id), (row) => !!row && (row.process?.placedAt ?? null) !== null)
  yield* inboxStore.insertSend(entry.sessionId, "a question", { type: "agent", session: id })

  return { sessionStore, inboxStore, sessions, inbox: yield* Inbox.Service, entryId: entry.sessionId, sender: id }
})

const inboxStatuses = (sender: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{
      status: string
    }>`SELECT status FROM inbox WHERE sender_session_id = ${sender} AND sender_type = 'agent'`.pipe(
      Effect.orDie,
      Effect.map((rows) => rows.map((row) => row.status)),
    ),
  )

const acceptedFacts = (session: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{
      n: number
    }>`SELECT COUNT(*) AS n FROM event WHERE type = 'session.execution.started.1' AND aggregate_id LIKE ${`%${session}%`}`.pipe(
      Effect.orDie,
      Effect.map((rows) => rows[0]!.n),
    ),
  )

describe.concurrent("an idle session takes its next batch", () => {
  test(
    "a take hands the batch once, opens one execution, and takes nothing while it is open",
    Effect.gen(function* () {
      const { sessionStore, inbox, entryId } = yield* entryAsked
      const taken = yield* inbox.take(entryId, undefined)
      assert.include(taken!.content, "a question")
      assert.deepStrictEqual(yield* sessionStore.openExecution(entryId), taken!.execution)

      const statusOf = SqlClient.SqlClient.pipe(
        Effect.flatMap(
          (sql) => sql<{ status: string }>`SELECT status FROM inbox
            WHERE recipient_session_id = ${entryId} AND instr(content, 'a question') > 0`,
        ),
        Effect.map((rows) => rows.map((row) => row.status)),
      )

      assert.deepStrictEqual(yield* statusOf, ["delivering"])
      assert.isUndefined(yield* inbox.take(entryId, undefined))
      assert.isTrue(yield* sessionStore.acceptExecution(entryId, taken!.execution))
      assert.deepStrictEqual(yield* statusOf, ["delivering"])
    }),
  )

  test(
    "a wait answers ready at once for a takeable batch, holds while an execution is open, and gives up after 25 s",
    Effect.gen(function* () {
      const { sessionStore, inbox, entryId } = yield* entryAsked
      assert.isTrue(yield* inbox.wait(entryId, undefined))
      const { execution } = (yield* inbox.take(entryId, undefined))!
      const held = yield* Effect.forkChild(inbox.wait(entryId, undefined))
      yield* TestClock.adjust("24 seconds")
      assert.isUndefined(held.pollUnsafe())
      yield* TestClock.adjust("2 seconds")
      assert.isFalse(yield* Fiber.join(held))
      assert.isTrue(yield* sessionStore.acceptExecution(entryId, execution))
    }),
  )

  test(
    "accepting an execution twice changes nothing, and accepting a closed one opens nothing",
    Effect.gen(function* () {
      const { sessionStore, inbox, entryId } = yield* entryAsked
      const { execution } = (yield* inbox.take(entryId, undefined))!
      assert.isTrue(yield* sessionStore.acceptExecution(entryId, execution))
      assert.isTrue(yield* sessionStore.acceptExecution(entryId, execution))
      assert.strictEqual(yield* acceptedFacts(entryId), 1)
      yield* sessionStore.closeExecution(entryId, execution, "completed", {})
      assert.isFalse(yield* sessionStore.acceptExecution(entryId, execution))
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
    }),
  )

  test(
    "a batch the harness never accepts ends not_started and is not recorded as failed",
    Effect.gen(function* () {
      const { sessionStore, sessions, inbox, entryId, sender } = yield* entryAsked
      const { execution } = (yield* inbox.take(entryId, undefined))!
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      yield* TestClock.adjust("9 seconds")
      yield* sessions.check(entryId)
      yield* until(sessionStore.getSession(entryId), (row) => row?.openExecution == null)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
      assert.isFalse(yield* sessionStore.acceptExecution(entryId, execution))
      assert.include((yield* sessionStore.latestReply(entryId))?.failure, "did not start the execution it was sent")
    }),
  )

  test(
    "a refusal reported again types the batch no second time, also through a rebuilt Session service",
    Effect.gen(function* () {
      const { sessions, inbox, entryId } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const { execution } = (yield* inbox.take(entryId, undefined))!
      yield* sessions.typeTaken(entryId, execution)
      const restarted = yield* restartSessions
      yield* restarted.typeTaken(entryId, execution)
      const typed = yield* herdr.callsTo("send")
      assert.lengthOf(
        typed.filter((c) => c.text?.includes("a question")),
        1,
      )
    }),
  )

  test(
    "a batch an earlier vibestd took is never typed by the fallback, and ends not_started without a failure",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, sessions, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const taken = (yield* inboxStore.takeInbox(entryId, undefined))!
      yield* sessions.typeTaken(entryId, taken.execution)
      const typed = yield* herdr.callsTo("send")
      assert.lengthOf(
        typed.filter((c) => c.text?.includes("a question")),
        0,
      )
      yield* TestClock.adjust("9 seconds")
      yield* sessions.check(entryId)
      yield* until(sessionStore.getSession(entryId), (row) => row?.openExecution == null)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
    }),
  )

  test(
    "a batch accepted and closed before the fallback send is not typed, and typing opens no second execution",
    Effect.gen(function* () {
      const { sessionStore, sessions, inbox, entryId } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const { execution } = (yield* inbox.take(entryId, undefined))!
      yield* sessionStore.acceptExecution(entryId, execution)
      yield* sessionStore.closeExecution(entryId, execution, "completed", {})
      yield* sessions.typeTaken(entryId, execution)
      const typed = yield* herdr.callsTo("send")
      assert.lengthOf(
        typed.filter((c) => c.text?.includes("a question")),
        0,
      )
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
    }),
  )

  test(
    "the fallback types a spilled batch exactly as it was taken, so the harness can match it",
    Effect.gen(function* () {
      const { inboxStore, sessions, inbox, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      yield* inboxStore.insertSend(entryId, "a second question", { type: "agent", session: sender })
      yield* inboxStore.insertSend(entryId, "a third question", { type: "agent", session: sender })
      const taken = (yield* inbox.take(entryId, undefined))!
      assert.lengthOf(taken.ids, 3)
      yield* sessions.typeTaken(entryId, taken.execution)
      const typed = (yield* herdr.callsTo("send")).map((c) => c.text)
      assert.deepStrictEqual(typed.at(-1), taken.content)
    }),
  )

  test(
    "typing the refused batch leaves the execution unaccepted until the harness reports it",
    Effect.gen(function* () {
      const { sessionStore, sessions, inbox, entryId } = yield* entryAsked
      const { execution } = (yield* inbox.take(entryId, undefined))!
      yield* sessions.typeTaken(entryId, execution)
      assert.isFalse(yield* sessionStore.executionAccepted(entryId))
      yield* sessions.userPrompt(entryId, "a question")
      assert.isFalse(yield* sessionStore.executionAccepted(entryId))
      assert.deepStrictEqual(yield* sessionStore.openExecution(entryId), execution)
      yield* sessionStore.acceptExecution(entryId, execution)
      assert.isTrue(yield* sessionStore.executionAccepted(entryId))
    }),
  )

  for (const status of ["working", "blocked", "unknown"] as const) {
    test(
      `a pulled batch the harness never accepted is not accepted by a ${status} runtime state`,
      Effect.gen(function* () {
        const { sessionStore, sessions, inbox, entryId, sender } = yield* entryAsked
        const herdr = yield* FakeRuntime
        yield* inbox.take(entryId, undefined)
        yield* herdr.updateAgent("test/coord", (agent) => ({ ...agent, status, seq: agent.seq + 1 }))
        yield* sessions.check(entryId)
        assert.isFalse(yield* sessionStore.executionAccepted(entryId))
        yield* TestClock.adjust("9 seconds")
        yield* sessions.check(entryId)
        yield* until(sessionStore.getSession(entryId), (row) => row?.openExecution == null)
        assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
        assert.isUndefined(yield* sessionStore.openExecution(entryId))
      }),
    )
  }

  test(
    "only a pulling session takes: a typed session's take is empty and leaves its rows pending, and a pulling session's rows are never typed",
    Effect.gen(function* () {
      const { sessions, inbox, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      yield* sessions.check(entryId)
      yield* TestClock.adjust("1 second")

      const typedToEntry = Effect.map(herdr.callsTo("send"), (calls) =>
        calls.filter((c) => c.terminal === "test/coord" && c.text?.includes("a question")),
      )

      assert.lengthOf(yield* typedToEntry, 0)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["pending"])
      assert.isDefined(yield* inbox.take(entryId, undefined))
      assert.isUndefined(yield* inbox.take(sender, undefined))
    }),
  )

  test(
    "a remote send taken by the entry names the remote address, not the user",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const remoteStore = yield* RemoteStore.Service
      const inbox = yield* Inbox.Service
      const repo = yield* makeRepository

      const entry = yield* sessionStore.startRoot(
        yield* projectOf(repo),
        "pulling-pi",
        false,
        { runtime: RUNTIME, target: { id: "test/coord" } },
        { agent: "coordinator" },
      )

      yield* herdr.seedAgent("test/coord")

      assert.strictEqual(
        yield* remoteStore.receiveRemoteItem({
          id: "7c1e2d3f-4a5b-4c6d-9e7f-8a9b0c1d2e3f",
          recipient: entry.sessionId,
          kind: "send",
          sender: "aaaaaaaa",
          from: { session: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", agent: "general", title: "Ask me", machine: "mb" },
          content: "report from afar",
        }),
        "queued",
      )
      const taken = yield* inbox.take(entry.sessionId, undefined)
      assert.deepStrictEqual(taken?.detail, [
        {
          sender: {
            type: "agent",
            session: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            agent: "general",
            title: "Ask me",
            machine: "mb",
          },
          message: "report from afar",
        },
      ])
      assert.isTrue(taken?.content.includes("<vibest-agent-message>") === true)
      assert.isTrue(taken?.content.includes("report from afar") === true)
    }),
  )

  test(
    "a working launch-argv execution on a pulling harness is not closed as not_started when a follow-up message arrives",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const processes = yield* FakeProcesses
      const sessionStore = yield* SessionStore.Service
      const sessions = yield* Session.Service
      const repo = yield* makeRepository
      yield* processes.set(60_000, "alive")
      yield* Ref.set(herdr.onStarted, (session) => sessionStore.patchLive(session, { ready: 1, pid: 60_000 }))
      const { id } = yield* sessions.run(yield* runInput(repo, "pulling-pi"))
      yield* until(sessionStore.getSession(id), (row) => !!row && (row.process?.placedAt ?? null) !== null)
      const first = yield* sessionStore.openExecution(id)
      assert.isDefined(first)
      assert.isFalse(yield* sessionStore.executionAccepted(id))
      yield* sessions.send(id, "follow-up while Turn 1 works")
      yield* TestClock.adjust("9 seconds")
      yield* sessions.check(id)
      assert.strictEqual(yield* sessionStore.openExecution(id), first)
      assert.strictEqual((yield* sessionStore.getSession(id))?.status, "working")
    }),
  )

  test(
    "a backlog of three non-user messages from different senders is one execution whose input points to one file",
    Effect.gen(function* () {
      const { inboxStore, inbox, entryId, sender } = yield* entryAsked
      const fs = yield* FileSystem.FileSystem
      const long = `plugin report\n${"x".repeat(200)}`
      yield* inboxStore.insertSend(entryId, "a vibest notice", { type: "vibest" })
      yield* inboxStore.insertSend(entryId, long, { type: "plugin", plugin: "watcher" })
      const taken = (yield* inbox.take(entryId, undefined))!
      const file = /written to (\S+) so/.exec(taken.content)?.[1]

      assert.lengthOf(taken.ids, 3)
      assert.match(taken.content, /^<vibest-message>\n<message>\n3 queued messages/)
      assert.include(taken.content, `- #1 [${sender}] a question`)
      assert.include(taken.content, "- #2 [vibest] a vibest notice")
      assert.include(taken.content, "- #3 [plugin watcher] plugin report")
      assert.notInclude(taken.content, "x".repeat(200))
      assert.include(yield* fs.readFileString(file!), long)
      assert.strictEqual((yield* fs.stat(file!)).mode & 0o777, 0o600)
      assert.isUndefined(yield* inbox.take(entryId, undefined))
    }),
  )

  test(
    "two short non-user messages stay inline and a user message is never batched with them",
    Effect.gen(function* () {
      const { inboxStore, inbox, entryId } = yield* entryAsked
      yield* inboxStore.insertSend(entryId, "a vibest notice", { type: "vibest" })
      yield* inboxStore.insertSend(entryId, "from the user", { type: "user" })
      const first = (yield* inbox.take(entryId, undefined))!

      assert.lengthOf(first.ids, 2)
      assert.include(first.content, "a question")
      assert.include(first.content, "a vibest notice")
      assert.notInclude(first.content, "from the user")
    }),
  )
})
