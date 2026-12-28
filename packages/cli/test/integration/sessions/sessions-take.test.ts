import { assert, describe } from "@effect/vitest"
import { restartDelivery, restartSessions } from "@vibest/cli/fakes/session"
import { idleSession, runInput, runWorking, test as plainTest } from "@vibest/cli/fakes/sessions-helpers"
import { projectOf } from "@vibest/core/fakes/directory"
import { HARNESSES, PULLING_PI } from "@vibest/core/fakes/harnesses"
import { joinVirtual, until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Inbox } from "@vibest/core/inbox"
import { WAKE_LINE } from "@vibest/core/inbox/spill"
import { InboxStore } from "@vibest/core/inbox/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { Session } from "@vibest/core/session"
import { Delivery } from "@vibest/core/session/delivery"
import { Reconcile } from "@vibest/core/session/reconcile"
import { sessionEnvelope } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { Environment } from "@vibest/schema/environment"
import { SessionId } from "@vibest/schema/id"
import { formatDelivery, type InboxRow } from "@vibest/schema/session"
import { Effect, Fiber, FileSystem } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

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
    {
      runtime: RUNTIME,
      target: { id: "test/coord" },
    },
    { agent: "coordinator" },
  )

  yield* herdr.seedAgent("test/coord")
  const { sessionId: id } = yield* sessions.run(yield* runInput(repo))
  yield* until(sessionStore.getSession(id), (row) => !!row && (row.process?.placedAt ?? null) !== null)
  yield* inboxStore.sendOnce(entry.sessionId, "a question", {
    type: "session",
    environmentId: sessionStore.environmentId,
    sessionId: id,
  })

  return {
    sessionStore,
    inboxStore,
    sessions,
    delivery: yield* Delivery.Service,
    reconcile: yield* Reconcile.Service,
    inbox: yield* Inbox.Service,
    entryId: entry.sessionId,
    sender: id,
  }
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
      assert.isTrue(yield* sessionStore.executionTaken(entryId))
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivered"])
    }),
  )

  test(
    "a wait answers ready at once for a takeable batch, holds while a claim is open, answers ready once it expires, and gives up after 25 s",
    Effect.gen(function* () {
      const { sessionStore, inbox, entryId } = yield* entryAsked
      assert.strictEqual(yield* inbox.wait(entryId, undefined), "ready")
      yield* inbox.take(entryId, undefined)
      const held = yield* Effect.forkChild(inbox.wait(entryId, undefined))
      yield* TestClock.adjust("7 seconds")
      assert.isUndefined(held.pollUnsafe())
      yield* TestClock.adjust("2 seconds")
      assert.strictEqual(yield* Fiber.join(held), "ready")
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      yield* sessionStore.acceptClaim(entryId, ids)
      const idle = yield* Effect.forkChild(inbox.wait(entryId, undefined))
      yield* TestClock.adjust("24 seconds")
      assert.isUndefined(idle.pollUnsafe())
      yield* TestClock.adjust("2 seconds")
      assert.isUndefined(yield* Fiber.join(idle))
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
      yield* sessionStore.closeExecution(entryId, execution, "completed", {})
      assert.isUndefined(yield* sessionStore.acceptClaim(entryId, ids))
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
    }),
  )

  test(
    "a claim the harness never accepts ends in a not_started execution, its rows wait again for the next take, and that take delivers them",
    Effect.gen(function* () {
      const { sessionStore, inbox, entryId, sender } = yield* entryAsked
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      yield* TestClock.adjust("9 seconds")
      yield* notStarted(sessionStore, entryId)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["pending"])
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
      const again = (yield* inbox.take(entryId, undefined))!
      assert.deepStrictEqual(again.messageIds, ids)
      assert.isDefined(yield* sessionStore.acceptClaim(entryId, again.messageIds))
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivered"])
    }),
  )

  test(
    "a batch taken while the harness compacts is not late, and its accept starts it after the compaction",
    Effect.gen(function* () {
      const { sessionStore, reconcile, inbox, entryId, sender } = yield* entryAsked
      yield* reconcile.compaction(entryId, true)
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      const told = yield* sessionStore.latestReply(entryId)
      yield* TestClock.adjust("2 minutes")
      assert.deepStrictEqual(yield* sessionStore.latestReply(entryId), told)
      assert.isUndefined(told)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      yield* reconcile.compaction(entryId, false)
      yield* TestClock.adjust("7 seconds")
      assert.isDefined(yield* sessionStore.acceptClaim(entryId, ids))
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivered"])
    }),
  )

  test(
    "a batch that never starts after a compaction is reported, the usual wait counted from its end",
    Effect.gen(function* () {
      const { sessionStore, reconcile, inbox, entryId, sender } = yield* entryAsked
      yield* inbox.take(entryId, undefined)
      yield* reconcile.compaction(entryId, true)
      yield* TestClock.adjust("2 minutes")
      assert.isUndefined(yield* sessionStore.latestReply(entryId))
      yield* reconcile.compaction(entryId, false)
      yield* TestClock.adjust("9 seconds")
      yield* notStarted(sessionStore, entryId)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["pending"])
    }),
  )

  test(
    "a program closed while it compacts leaves no batch taken: its message fails like any undelivered one",
    Effect.gen(function* () {
      const { sessions, reconcile, inbox, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      yield* inbox.take(entryId, undefined)
      yield* reconcile.compaction(entryId, true)
      yield* TestClock.adjust("2 minutes")
      yield* herdr.updateAgent("test/coord", (agent) => ({ ...agent, alive: false }))
      yield* sessions.check(entryId)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["failed"])
    }),
  )

  test(
    "an accept that comes after its claim expired delivers the batch once and leaves no second take",
    Effect.gen(function* () {
      const { sessionStore, inbox, entryId, sender } = yield* entryAsked
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      yield* TestClock.adjust("9 seconds")
      yield* notStarted(sessionStore, entryId)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["pending"])
      const late = (yield* sessionStore.acceptClaim(entryId, ids))!
      assert.strictEqual(yield* sessionStore.openExecution(entryId), late)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivered"])
      assert.isUndefined(yield* sessionStore.acceptClaim(entryId, ids))
      yield* sessionStore.closeExecution(entryId, late, "completed", {})
      assert.isUndefined(yield* inbox.take(entryId, undefined))
    }),
  )

  const ends = [
    {
      ending: "fails",
      ended: "failed",
      end: (store: SessionStore.Interface, id: string, execution: number) =>
        store.closeExecution(id, execution, "failed", { failure: { message: "the model failed" } }),
    },
    {
      ending: "is interrupted",
      ended: "was interrupted",
      end: (store: SessionStore.Interface, id: string, execution: number) =>
        store.closeExecution(id, execution, "interrupted", {}),
    },
    {
      ending: "is lost",
      ended: "was lost",
      end: (store: SessionStore.Interface, id: string, execution: number) =>
        store.closeExecution(id, execution, "lost", {}),
    },
    {
      ending: "is lost to an archive",
      ended: "was lost",
      end: (store: SessionStore.Interface, id: string) => store.archive(id),
    },
  ]

  for (const { ending, ended, end } of ends)
    test(
      `rows a started execution took stay delivered when it ${ending}, and their sender learns it ended before replying`,
      Effect.gen(function* () {
        const { sessionStore, inboxStore, inbox, entryId, sender } = yield* entryAsked
        const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
        const execution = (yield* sessionStore.acceptClaim(entryId, ids))!

        const second = (yield* inboxStore.sendOnce(entryId, "a second question", {
          type: "session",
          environmentId: sessionStore.environmentId,
          sessionId: sender,
        }))!.row!

        assert.deepStrictEqual(yield* inboxStore.claim(entryId, [second.id], execution), [second.id])
        yield* end(sessionStore, entryId, execution)
        assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivered", "delivered"])
        const sql = yield* SqlClient.SqlClient

        const notices = yield* sql<{ text: string }>`SELECT text FROM inbox
          WHERE recipient_session_id = ${sender} AND sender_type = 'vibest'`.pipe(Effect.orDie)

        assert.lengthOf(notices, 1)
        assert.include(notices[0]!.text, `was delivered, but the execution it went into ${ended} before replying`)
        assert.include(notices[0]!.text, "a second question")
      }),
    )

  for (const confirmed of [true, false])
    test(
      `whoever archives an agent is not told about their own message, ${confirmed ? "interrupted" : "lost"} with it; another sender is`,
      Effect.gen(function* () {
        const { id, entryId, sessions, sessionStore, inboxStore } = yield* runWorking(yield* makeRepository)

        const from = (sessionId: SessionId) =>
          ({ type: "session", environmentId: sessionStore.environmentId, sessionId }) as const

        const { sessionId: other } = yield* sessions.run(yield* runInput(yield* makeRepository))
        const execution = (yield* sessionStore.openExecution(id))!
        const own = yield* inboxStore.sendOnce(id, "from the archiver", from(entryId))
        const others = yield* inboxStore.sendOnce(id, "from another", from(other))
        yield* inboxStore.claim(id, [own!.row!.id, others!.row!.id], execution)
        const interrupting = yield* (yield* FakeRuntime).hold("send", id)
        const archiving = yield* Effect.forkChild(sessions.archive(id, { actor: from(entryId) }))
        yield* interrupting.reached

        if (confirmed) yield* sessionStore.closeExecution(id, execution, "interrupted")
        yield* interrupting.release()
        yield* joinVirtual(Fiber.join(archiving))
        const sql = yield* SqlClient.SqlClient

        const notices = yield* sql<{ recipient: string; text: string }>`SELECT recipient_session_id AS recipient, text
          FROM inbox WHERE sender_type = 'vibest' AND instr(text, 'before replying') > 0`.pipe(Effect.orDie)

        assert.deepStrictEqual(
          notices.map(({ recipient }) => recipient),
          [other],
        )
        assert.include(notices[0]!.text, `${confirmed ? "was interrupted" : "was lost"} before replying`)
        assert.include(notices[0]!.text, "from another")
        assert.notInclude(notices[0]!.text, "from the archiver")
      }),
    )

  test(
    "rows typed into an execution are delivered when it completes",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, entryId, sender } = yield* entryAsked
      const [row] = yield* inboxStore.pendingInbox(entryId)
      const execution = (yield* sessionStore.startObserved(entryId, "a question", 1))!
      assert.deepStrictEqual(yield* inboxStore.claim(entryId, [row!.id], execution), [row!.id])
      yield* sessionStore.closeExecution(entryId, execution, "completed", {})
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivered"])
    }),
  )

  test(
    "a claim waits through a long typed execution and expires only once the session is idle again",
    Effect.gen(function* () {
      const { sessionStore, delivery, inbox, entryId, sender } = yield* entryAsked
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      yield* delivery.userPrompt(entryId, "a long typed question")
      const typed = (yield* sessionStore.openExecution(entryId))!
      yield* TestClock.adjust("60 seconds")
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivering"])
      yield* sessionStore.closeExecution(entryId, typed, "completed", {})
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
      const { sessionStore, inboxStore, delivery, inbox, entryId, sender } = yield* entryAsked
      const sql = yield* SqlClient.SqlClient
      yield* delivery.userPrompt(entryId, "a typed question")
      const typed = (yield* sessionStore.openExecution(entryId))!
      yield* sql`UPDATE inbox SET status = 'delivering' WHERE recipient_session_id = ${entryId} AND status = 'pending'`
      assert.lengthOf(yield* inboxStore.claimed(entryId), 1)
      yield* restartSessions
      yield* TestClock.adjust("1 second")
      yield* sessionStore.closeExecution(entryId, typed, "completed", {})
      yield* inboxStore.sendOnce(entryId, "a second question", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: sender,
      })
      yield* TestClock.adjust("9 seconds")
      yield* notStarted(sessionStore, entryId)
      assert.deepStrictEqual(yield* inboxStore.claimed(entryId), [])
      assert.include((yield* inbox.take(entryId, undefined))?.content, "a second question")
    }),
  )

  const steerFrom = (
    sessionStore: SessionStore.Interface,
    inboxStore: InboxStore.Interface,
    entryId: string,
    sender: string,
    text: string,
  ) =>
    inboxStore.sendOnce(
      entryId,
      text,
      { type: "session", environmentId: sessionStore.environmentId, sessionId: SessionId.make(sender) },
      undefined,
      "steer",
    )

  test(
    "a refused take returns its rows to pending and types only the wake line, once also when reported again through a rebuilt Session service",
    Effect.gen(function* () {
      const { delivery, inbox, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const { messageIds: ids } = (yield* inbox.take(entryId, undefined))!
      yield* delivery.refused(entryId, ids)
      const restarted = yield* restartDelivery
      yield* restarted.refused(entryId, ids)
      const typed = (yield* herdr.callsTo("send")).map((c) => c.text)
      assert.deepStrictEqual(typed.filter((t) => t?.startsWith(WAKE_LINE) || t?.includes("a question")).length, 1)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["pending"])
    }),
  )

  test(
    "a refused take while the box holds a draft returns its rows to pending and types nothing",
    Effect.gen(function* () {
      const { delivery, inbox, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const { messageIds } = (yield* inbox.take(entryId, undefined))!
      yield* delivery.refused(entryId, messageIds, true)
      assert.isFalse((yield* herdr.callsTo("send")).some((c) => c.text?.startsWith(WAKE_LINE)))
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["pending"])
    }),
  )

  test(
    "a late refusal of an accepted batch types nothing, and the refusal of the batch claimed after it types the wake line",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, delivery, inbox, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const { messageIds: first } = (yield* inbox.take(entryId, undefined))!
      const execution = (yield* sessionStore.acceptClaim(entryId, first))!
      yield* sessionStore.closeExecution(entryId, execution, "completed", {})
      yield* inboxStore.sendOnce(entryId, "a second question", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: sender,
      })
      const { messageIds: second } = (yield* inbox.take(entryId, undefined))!
      const woken = Effect.map(herdr.callsTo("send"), (calls) => calls.filter((c) => c.text?.startsWith(WAKE_LINE)))

      yield* delivery.refused(entryId, first)
      assert.lengthOf(yield* woken, 0)
      yield* delivery.refused(entryId, second)
      assert.lengthOf(yield* woken, 1)
      assert.isUndefined(yield* sessionStore.openExecution(entryId))
    }),
  )

  test(
    "the wake line typed after a refusal carries an id; a take with that id takes the next batch once, steer first, and a take with any other id takes nothing",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, delivery, inbox, entryId, sender } = yield* entryAsked
      const herdr = yield* FakeRuntime
      const { messageIds } = (yield* inbox.take(entryId, undefined))!
      yield* steerFrom(sessionStore, inboxStore, entryId, sender, "a steer")
      yield* delivery.refused(entryId, messageIds)
      const typed = (yield* herdr.callsTo("send")).map((c) => c.text).find((t) => t?.startsWith(WAKE_LINE))!
      const wake = /^vibest: you have new messages \[([a-z0-9]{6})\]$/.exec(typed)![1]!
      assert.isUndefined(yield* inbox.takeWoken(entryId, "000000"))
      const woken = (yield* inbox.takeWoken(entryId, wake))!
      assert.isFalse(woken.content.startsWith("Steer:"))
      assert.isBelow(woken.content.indexOf("a steer"), woken.content.indexOf("a question"))
      assert.isUndefined(yield* inbox.takeWoken(entryId, wake))
      const execution = (yield* delivery.userPrompt(entryId, typed))!
      assert.strictEqual(yield* sessionStore.acceptClaim(entryId, woken.messageIds), execution)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["delivered", "delivered"])
    }),
  )

  test(
    "a turn take during a started execution takes only the pending steers, under the steer header, and leaves follow-ups pending",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, delivery, inbox, entryId, sender } = yield* entryAsked
      const execution = (yield* delivery.userPrompt(entryId, "working"))!
      assert.isUndefined(yield* inbox.take(entryId, undefined, true))
      assert.isUndefined(yield* inbox.take(entryId, undefined))
      yield* steerFrom(sessionStore, inboxStore, entryId, sender, "a steer")
      assert.strictEqual(yield* inbox.wait(entryId, undefined), "ready")
      const steered = (yield* inbox.take(entryId, undefined, true))!
      assert.isTrue(steered.content.startsWith("Steer: arrived while you worked.\n\n"))
      assert.include(steered.content, "a steer")
      assert.notInclude(steered.content, "a question")
      yield* steerFrom(sessionStore, inboxStore, entryId, sender, "a second steer")
      const again = (yield* inbox.take(entryId, undefined, true))!
      assert.include(again.content, "a second steer")
      assert.strictEqual(yield* sessionStore.acceptClaim(entryId, steered.messageIds), execution)
      assert.strictEqual(yield* sessionStore.acceptClaim(entryId, again.messageIds), execution)
      assert.deepStrictEqual(yield* inboxStatuses(sender), ["pending", "delivered", "delivered"])
    }),
  )

  test(
    "steers go in the order they were sent, ahead of follow-ups, in a turn take and an idle take",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, delivery, inbox, entryId, sender } = yield* entryAsked
      yield* steerFrom(sessionStore, inboxStore, entryId, sender, "use 3000")
      yield* steerFrom(sessionStore, inboxStore, entryId, sender, "no, use 4000")
      const idle = (yield* inboxStore.pendingInbox(entryId)).map((r) => r.text)
      assert.lengthOf(idle, 3)
      assert.include(idle[0], "use 3000")
      assert.include(idle[1], "no, use 4000")
      yield* delivery.userPrompt(entryId, "working")
      const steered = (yield* inbox.take(entryId, undefined, true))!
      assert.isBelow(steered.content.indexOf("use 3000"), steered.content.indexOf("no, use 4000"))
    }),
  )

  test(
    "an idle take batches follow-ups and steers together, steers first, with no header",
    Effect.gen(function* () {
      const { sessionStore, inboxStore, inbox, entryId, sender } = yield* entryAsked
      yield* steerFrom(sessionStore, inboxStore, entryId, sender, "a steer")
      assert.isUndefined(yield* inbox.take(entryId, undefined, true))
      const taken = (yield* inbox.take(entryId, undefined))!
      assert.lengthOf(taken.messageIds, 2)
      assert.isTrue(taken.content.startsWith("<"))
      assert.isBelow(taken.content.indexOf("a steer"), taken.content.indexOf("a question"))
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
        assert.deepStrictEqual(yield* inboxStatuses(sender), ["pending"])
        assert.isUndefined(yield* sessionStore.openExecution(entryId))
      }),
    )
  }

  test(
    "a pulling session's rows are never typed and stay pending until taken",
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
    "an idle typed session cannot take its ready batch and leaves it pending",
    Effect.gen(function* () {
      const { id, sessionStore, inboxStore } = yield* idleSession(yield* makeRepository)
      const inbox = yield* Inbox.Service
      const held = yield* (yield* FakeRuntime).hold("state", id)
      const row = (yield* inboxStore.sendOnce(id, "for typing"))?.row
      yield* held.reached

      assert.strictEqual((yield* sessionStore.getSession(id))?.status, "idle")
      assert.isTrue(yield* inboxStore.inboxReady(id, undefined))
      assert.isUndefined(yield* inbox.take(id, undefined))
      assert.deepStrictEqual(yield* inboxStore.pendingInbox(id), [row])
      yield* held.release()
    }),
  )

  test(
    "a remote send taken by the entry names the remote session, its environment only in the envelope",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const remoteStore = yield* RemoteStore.Service
      const inbox = yield* Inbox.Service
      const repo = yield* makeRepository

      const entry = yield* sessionStore.startRoot(
        yield* projectOf(repo),
        "pulling-pi",
        { runtime: RUNTIME, target: { id: "test/coord" } },
        { agent: "coordinator" },
      )

      yield* herdr.seedAgent("test/coord")
      const remoteId = Environment.Id.make("11111111-1111-4111-8111-111111111111")
      const remote = { environmentId: remoteId, sessionId: SessionId.make("ses_aaaaaaaaaaaa0000000000000A") }
      const local = { environmentId: sessionStore.environmentId, sessionId: entry.sessionId }
      yield* sessionStore.linkSessions([{ from: local, to: remote }], { type: "session", ...local })

      assert.strictEqual(
        yield* remoteStore.receiveRemoteItem({
          id: "7c1e2d3f-4a5b-4c6d-9e7f-8a9b0c1d2e3f",
          environmentId: remoteId,
          recipient: entry.sessionId,
          type: "send",
          sender: remote.sessionId,
          environmentName: "mb",
          actor: {
            type: "session",
            ...remote,
            agent: "general",
            title: "Ask me",
          },
          text: "report from afar",
        }),
        "queued",
      )
      const taken = yield* inbox.take(entry.sessionId, undefined)
      assert.deepStrictEqual(taken?.detail, [
        {
          sender: {
            type: "session",
            ...remote,
            agent: "general",
            title: "Ask me",
          },
          text: "report from afar",
        },
      ])
      assert.strictEqual(formatDelivery(taken!.detail), `Message from @General · Ask me (${remote.sessionId})`)
      assert.strictEqual(
        taken!.content,
        sessionEnvelope(remote.sessionId, "report from afar", { environmentId: remoteId }),
      )
    }),
  )

  test(
    "a user message goes first, then twelve messages sent while busy reach four turns once, in order and in full",
    Effect.gen(function* () {
      const { inboxStore, sessionStore, inbox, entryId } = yield* entryAsked
      const first = (yield* inbox.take(entryId, undefined))!
      const busy = (yield* sessionStore.acceptClaim(entryId, first.messageIds))!
      const queued: Array<InboxRow> = []

      for (let n = 1; n <= 12; n++) {
        const sent = yield* inboxStore.sendOnce(entryId, `report ${n}\nfull details ${n}`, {
          type: "plugin",
          plugin: "watcher",
        })

        queued.push(sent!.row!)
      }

      yield* inboxStore.sendOnce(entryId, "Please check this first")
      assert.isUndefined(yield* inbox.take(entryId, undefined))
      yield* sessionStore.closeExecution(entryId, busy, "completed", {})
      const user = (yield* inbox.take(entryId, undefined))!
      assert.strictEqual(user.content, "Please check this first\n\n12 more messages wait.")
      assert.lengthOf(user.messageIds, 1)
      const personal = (yield* sessionStore.acceptClaim(entryId, user.messageIds))!
      yield* sessionStore.closeExecution(entryId, personal, "completed", {})
      yield* TestClock.adjust("5 minutes")

      for (const start of [0, 3, 6, 9]) {
        assert.strictEqual(yield* inbox.wait(entryId, undefined), "ready")
        const taken = (yield* inbox.take(entryId, undefined))!
        const expected = queued.slice(start, start + 3)
        assert.deepStrictEqual(
          taken.messageIds,
          expected.map((r) => r.id),
        )
        const notice = start === 9 ? "" : `\n\n${9 - start} more messages wait.`
        assert.strictEqual(taken.content, expected.map((r) => r.text).join("\n\n") + notice)
        const execution = (yield* sessionStore.acceptClaim(entryId, taken.messageIds))!
        yield* sessionStore.closeExecution(entryId, execution, "completed", {})
      }

      assert.isUndefined(yield* inbox.take(entryId, undefined))
      assert.isEmpty(yield* inboxStore.pendingInbox(entryId))
    }),
  )

  test(
    "three non-user messages over 16 KiB from different senders point to one file",
    Effect.gen(function* () {
      const { inboxStore, inbox, entryId, sender } = yield* entryAsked
      const fs = yield* FileSystem.FileSystem
      const long = `plugin report\n${"x".repeat(16_384)}`
      yield* inboxStore.sendOnce(entryId, "a vibest notice", { type: "vibest" })
      yield* inboxStore.sendOnce(entryId, long, { type: "plugin", plugin: "watcher" })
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
      const { inboxStore, inbox, sessionStore, entryId } = yield* entryAsked
      yield* inboxStore.sendOnce(entryId, "a vibest notice", { type: "vibest" })
      yield* inboxStore.sendOnce(entryId, "from the user", { type: "user" })
      const first = (yield* inbox.take(entryId, undefined))!

      assert.lengthOf(first.messageIds, 1)
      assert.strictEqual(first.content, "from the user\n\n2 more messages wait.")
      const execution = (yield* sessionStore.acceptClaim(entryId, first.messageIds))!
      yield* sessionStore.closeExecution(entryId, execution, "completed", {})
      yield* TestClock.adjust("5 minutes")
      const second = (yield* inbox.take(entryId, undefined))!
      assert.lengthOf(second.messageIds, 2)
      assert.include(second.content, "a question")
      assert.include(second.content, "a vibest notice")
      assert.notInclude(second.content, "from the user")
    }),
  )
})
