import { assert, describe } from "@effect/vitest"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { makeRepository, restartSessions } from "@vibest/testkit/session"
import { runInput, sqlNotices, test as plainTest } from "@vibest/testkit/sessions-helpers"
import { Effect, Fiber, FileSystem, Ref } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

import { projectOf } from "../../core/fakes/directory.ts"
import { FakeProcesses } from "../../core/fakes/fake-processes.ts"
import { HARNESSES, PULLING_PI } from "../../core/fakes/harnesses.ts"
import { until } from "../../core/fakes/observe.ts"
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
  const { sessionId: id } = yield* sessions.run(yield* runInput(repo))
  yield* until(sessionStore.getSession(id), (row) => !!row && (row.process?.placedAt ?? null) !== null)
  yield* inboxStore.insertSend(entry.sessionId, "a question", { type: "session", sessionId: id })

  return { sessionStore, inboxStore, sessions, inbox: yield* Inbox.Service, entryId: entry.sessionId, sender: id }
})

const inboxStatuses = (sender: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{
      status: string
    }>`SELECT status FROM inbox WHERE sender_session_id = ${sender} AND sender_type = 'session'`.pipe(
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
  const notStarted = (sessionStore: SessionStore.Interface, entryId: string) =>
    until(sessionStore.latestReply(entryId), (reply) =>
      (reply?.failure ?? "").includes("did not start the execution it was sent"),
    )

  test(
    "a take claims the batch once and opens no execution; its accept opens one and delivers the batch into it",
    Effect.gen(function* () {
      const { sessionStore, inbox, entryId, sender } = yield* entryAsked
      const taken = yield* inbox.take(entryId, undefined)
      assert.include(taken!.content, "a question")
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      assert.isUndefined(yield* inbox.take(entryId, undefined))
      const execution = yield* sessionStore.acceptClaim(entryId, taken!.messageIds)
      assert.isDefined(execution)
      assert.strictEqual(yield* sessionStore.openExecution(entryId), execution)
      assert.isTrue(yield* sessionStore.executionAccepted(entryId))
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivered"])
    }),
  )

  test(
    "a wait answers ready at once for a takeable batch, holds while a claim is open, and gives up after 25 s",
    Effect.gen(function* () {
      const { inbox, entryId } = yield* entryAsked
      assert.strictEqual(yield* inbox.wait(entryId, undefined), "ready")
      yield* inbox.take(entryId, undefined)
      const held = yield* Effect.forkChild(inbox.wait(entryId, undefined))
      yield* TestClock.adjust("24 seconds")
      assert.isUndefined(held.pollUnsafe())
      yield* TestClock.adjust("2 seconds")
      assert.isUndefined(yield* Fiber.join(held))
    }),
  )

  test(
    "an interrupt names its execution and reaches each process once: a held wait answers it, the same process's next wait holds, another process's wait gets it while that execution is open, and none once it has ended",
    Effect.gen(function* () {
      const { inbox, entryId, sessionStore } = yield* entryAsked
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      const execution = (yield* sessionStore.acceptClaim(entryId, ids))!
      const held = yield* Effect.forkChild(inbox.wait(entryId, 1))
      yield* TestClock.adjust("1 second")
      assert.isUndefined(held.pollUnsafe())

      const holds = (process: number) =>
        Effect.gen(function* () {
          const again = yield* Effect.forkChild(inbox.wait(entryId, process))
          yield* TestClock.adjust("1 second")
          assert.isUndefined(again.pollUnsafe())
          yield* Fiber.interrupt(again)
        })

      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* inbox.interrupt(entryId, execution)
          assert.deepStrictEqual(yield* Fiber.join(held), { interrupt: execution })
          yield* holds(1)
          assert.deepStrictEqual(yield* inbox.wait(entryId, 2), { interrupt: execution })
          yield* holds(2)
          yield* sessionStore.closeExecution(entryId, execution, "interrupted", {})
          yield* holds(3)
        }),
      )
    }),
  )

  test(
    "accepting a claim twice changes nothing, and accepting a claim already delivered opens nothing",
    Effect.gen(function* () {
      const { sessionStore, inbox, entryId } = yield* entryAsked
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      const execution = (yield* sessionStore.acceptClaim(entryId, ids))!
      assert.isUndefined(yield* sessionStore.acceptClaim(entryId, ids))
      assert.strictEqual(yield* acceptedFacts(entryId), 1)
      yield* sessionStore.closeExecution(entryId, execution, "succeeded", {})
      assert.isUndefined(yield* sessionStore.acceptClaim(entryId, ids))
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
    }),
  )

  test(
    "a claim the harness never accepts ends in a not_started execution, its rows stay delivering, and a late accept is refused",
    Effect.gen(function* () {
      const { sessionStore, inbox, entryId, sender } = yield* entryAsked
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      yield* TestClock.adjust("9 seconds")
      yield* notStarted(sessionStore, entryId)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
      assert.isUndefined(yield* sessionStore.acceptClaim(entryId, ids))
    }),
  )

  test(
    "a short pulled turn after an execution whose idle was seen before its end hook gets its own hook grace: it completes and sends no error notice",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, sessions, inbox, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const sql = yield* SqlClient.SqlClient

      const turn = Effect.gen(function* () {
        const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
        const execution = (yield* sessionStore.acceptClaim(entryId, ids))!
        yield* herdr.endExecution("test/coord")
        yield* sessions.check(entryId)

        return execution
      })

      const first = yield* turn
      yield* sessionStore.closeExecution(entryId, first, "succeeded", {})
      yield* TestClock.adjust("1 minute")
      yield* inboxStore.insertSend(entryId, "a second question", { type: "session", sessionId: sender })
      const second = yield* turn
      assert.strictEqual(yield* sessionStore.openExecution(entryId), second)
      yield* sessionStore.closeExecution(entryId, second, "succeeded", {})

      const outcomes = yield* sql<{
        outcome: string | null
      }>`SELECT outcome FROM execution WHERE session_id = ${entryId} ORDER BY id`

      assert.deepStrictEqual(
        outcomes.map((row) => row.outcome),
        ["succeeded", "succeeded"],
      )
      assert.isFalse(
        (yield* sqlNotices(entryId)).some((notice) => notice.includes("ended its execution with an error")),
      )
    }),
  )

  test(
    "a claim waits through a long typed execution and expires only once the session is idle again",
    Effect.gen(function* () {
      const { sessionStore, sessions, inbox, entryId, sender } = yield* entryAsked
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      yield* sessions.userPrompt(entryId, "a long typed question")
      const typed = (yield* sessionStore.openExecution(entryId))!
      yield* TestClock.adjust("60 seconds")
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      yield* sessionStore.closeExecution(entryId, typed, "succeeded", {})
      yield* TestClock.adjust("7 seconds")
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
      const accepted = (yield* sessionStore.acceptClaim(entryId, ids))!
      assert.isAbove(accepted, typed)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivered"])
    }),
  )

  test(
    "a claim outstanding while an execution is open when vibestd starts expires once that execution ends, and takes go on",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, sessions, inbox, entryId, sender } = yield* entryAsked
      const sql = yield* SqlClient.SqlClient
      yield* sessions.userPrompt(entryId, "a typed question")
      const typed = (yield* sessionStore.openExecution(entryId))!
      yield* sql`UPDATE inbox SET status = 'delivering' WHERE recipient_session_id = ${entryId} AND status = 'pending'`
      assert.lengthOf(yield* inboxStore.claimed(entryId), 1)
      yield* restartSessions
      yield* TestClock.adjust("1 second")
      yield* sessionStore.closeExecution(entryId, typed, "succeeded", {})
      yield* inboxStore.insertSend(entryId, "a second question", { type: "session", sessionId: sender })
      yield* TestClock.adjust("9 seconds")
      yield* notStarted(sessionStore, entryId)
      assert.deepStrictEqual(yield* inboxStore.claimed(entryId), [])
      assert.include((yield* inbox.take(entryId, undefined))?.content, "a second question")
    }),
  )

  test(
    "a refusal reported again types the batch no second time, also through a rebuilt Session service",
    Effect.gen(function* () {
      const { sessions, inbox, entryId } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      yield* sessions.typeTaken(entryId, ids)
      const restarted = yield* restartSessions
      yield* restarted.typeTaken(entryId, ids)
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
      const rows = (yield* inboxStore.takeInbox(entryId, undefined))!
      yield* sessions.typeTaken(
        entryId,
        rows.map((r) => r.id),
      )
      const typed = yield* herdr.callsTo("send")
      assert.lengthOf(
        typed.filter((c) => c.text?.includes("a question")),
        0,
      )
      yield* TestClock.adjust("9 seconds")
      yield* notStarted(sessionStore, entryId)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
    }),
  )

  test(
    "a batch accepted and closed before the fallback send is not typed, and typing opens no second execution",
    Effect.gen(function* () {
      const { sessionStore, sessions, inbox, entryId } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      const execution = (yield* sessionStore.acceptClaim(entryId, ids))!
      yield* sessionStore.closeExecution(entryId, execution, "succeeded", {})
      yield* sessions.typeTaken(entryId, ids)
      const typed = yield* herdr.callsTo("send")
      assert.lengthOf(
        typed.filter((c) => c.text?.includes("a question")),
        0,
      )
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
    }),
  )

  test(
    "a late refusal of a closed batch does not type the batch claimed after it, which its own refusal still types once",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, sessions, inbox, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const { messageIds: first } = (yield* inbox.take(entryId, undefined))!
      const execution = (yield* sessionStore.acceptClaim(entryId, first))!
      yield* sessionStore.closeExecution(entryId, execution, "succeeded", {})
      yield* inboxStore.insertSend(entryId, "a second question", { type: "session", sessionId: sender })
      const { messageIds: second } = (yield* inbox.take(entryId, undefined))!

      const typedSecond = Effect.map(herdr.callsTo("send"), (calls) =>
        calls.filter((c) => c.text?.includes("a second question")),
      )

      yield* sessions.typeTaken(entryId, first)
      assert.lengthOf(yield* typedSecond, 0)
      yield* sessions.typeTaken(entryId, second)
      assert.lengthOf(yield* typedSecond, 1)
    }),
  )

  test(
    "the fallback types a spilled batch exactly as it was taken, so the harness can match it",
    Effect.gen(function* () {
      const { inboxStore, sessions, inbox, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      yield* inboxStore.insertSend(entryId, "a second question", { type: "session", sessionId: sender })
      yield* inboxStore.insertSend(entryId, "a third question", { type: "session", sessionId: sender })
      const taken = (yield* inbox.take(entryId, undefined))!
      assert.lengthOf(taken.messageIds, 3)
      yield* sessions.typeTaken(entryId, taken.messageIds)
      const typed = (yield* herdr.callsTo("send")).map((c) => c.text)
      assert.deepStrictEqual(typed.at(-1), taken.content)
    }),
  )

  test(
    "a typed prompt during a claim opens its own execution, and the claim's accept joins the execution still open",
    Effect.gen(function* () {
      const { sessionStore, sessions, inbox, entryId, sender } = yield* entryAsked
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      yield* sessions.typeTaken(entryId, ids)
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
      yield* sessions.userPrompt(entryId, "a question")
      const typed = (yield* sessionStore.openExecution(entryId))!
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      assert.strictEqual(yield* sessionStore.acceptClaim(entryId, ids), typed)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivered"])
    }),
  )

  for (const status of ["working", "blocked", "unknown"] as const) {
    test(
      `a claim the harness never accepted is not accepted by a ${status} runtime state`,
      Effect.gen(function* () {
        const { sessionStore, sessions, inbox, entryId, sender } = yield* entryAsked
        const herdr = yield* FakeRuntime
        yield* inbox.take(entryId, undefined)
        yield* herdr.updateAgent("test/coord", (agent) => ({ ...agent, status, seq: agent.seq + 1 }))
        yield* sessions.check(entryId)
        assert.isUndefined(yield* sessionStore.openExecution(entryId))
        yield* TestClock.adjust("9 seconds")
        yield* notStarted(sessionStore, entryId)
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
      const remoteId = "11111111-1111-4111-8111-111111111111"
      yield* sessionStore.linkSessions([
        { from: entry.sessionId, to: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", machineId: remoteId },
      ])

      assert.strictEqual(
        yield* remoteStore.receiveRemoteItem({
          id: "7c1e2d3f-4a5b-4c6d-9e7f-8a9b0c1d2e3f",
          machineId: remoteId,
          recipient: entry.sessionId,
          type: "send",
          sender: "aaaaaaaa",
          machine: "mb",
          actor: {
            type: "session",
            sessionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            agent: "general",
            title: "Ask me",
          },
          content: "report from afar",
        }),
        "queued",
      )
      const taken = yield* inbox.take(entry.sessionId, undefined)
      assert.deepStrictEqual(taken?.detail, [
        {
          sender: {
            type: "session",
            sessionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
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
      const { sessionId: id } = yield* sessions.run(yield* runInput(repo, "pulling-pi"))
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

      assert.lengthOf(taken.messageIds, 3)
      assert.match(taken.content, /^<vibest-message>\n<message>\n3 queued messages/)
      assert.include(taken.content, `- #1 [session ${sender}] a question`)
      assert.include(taken.content, "- #2 [the vibest] a vibest notice")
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

      assert.lengthOf(first.messageIds, 2)
      assert.include(first.content, "a question")
      assert.include(first.content, "a vibest notice")
      assert.notInclude(first.content, "from the user")
    }),
  )
})
