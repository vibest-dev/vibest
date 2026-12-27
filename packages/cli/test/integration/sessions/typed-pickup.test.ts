import { assert, describe } from "@effect/vitest"
import { runInput, runWorking, sqlNotices, test } from "@vibest/cli/fakes/sessions-helpers"
import { executionStateOf } from "@vibest/core/database/rows"
import { joinVirtual, replyOf, settled, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { Session } from "@vibest/core/session"
import { noticeEnvelope } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import type { Actor } from "@vibest/schema/event"
import { SessionId } from "@vibest/schema/id"
import { Effect, Fiber } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const EMPTY_BOX = "Shift+Tab:mode  │  Ctrl+.:shortcuts"

const idleGrok = Effect.gen(function* () {
  const rt = yield* FakeRuntime
  const integration = yield* Integration.Service
  const { id, sessions, sessionStore, inboxStore } = yield* runWorking(yield* makeRepository, "grok")
  yield* writeEnd(id, "grok", { text: "status: completed" })
  yield* rt.endExecution(id)
  yield* sessions.check(id)
  yield* settled
  yield* rt.updateAgent(id, (agent) => ({ ...agent, registerPrompt: false }))
  const who = { id, harness: "grok", process: yield* sessionStore.currentProcessId(id) }

  const typed = untilVirtual(sessions.inMemory, (memory) => memory.locks === 0)

  return {
    id,
    checking: rt.hold("state", id),
    queue: (text: string) => sessions.send(id, text, { type: "vibest" }),
    held: rt.hold("send", id),
    send: (text: string) => sessions.send(id, text),
    take: Effect.fnUntraced(function* (text: string, sender?: Actor) {
      const held = yield* rt.hold("send", id)
      yield* sessions.send(id, text, sender)
      yield* held.reached
      yield* held.release()
      yield* typed
    }),
    reports: (prompt: string) =>
      integration.prompt(who, JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt })),
    ends: (reply: string) =>
      integration.executionEnd(
        who,
        JSON.stringify({ hook_event_name: "Stop", reason: "end_turn", lastAssistantMessage: reply }),
      ),
    stopped: integration.executionEnd(
      who,
      JSON.stringify({ hook_event_name: "StopCancelled", reason: "user_cancelled", cancelledBy: "user" }),
    ),
    interrupt: sessions.interrupt(id),
    check: sessions.check(id),
    keys: Effect.map(rt.callsTo("send"), (calls) => calls.flatMap(({ keys }) => (keys === undefined ? [] : [keys]))),
    fails: (error: string) =>
      integration.executionEnd(who, JSON.stringify({ hook_event_name: "Stop", reason: "end_turn", error })),
    blocked: (screen: string) =>
      Effect.andThen(
        rt.updateAgent(id, (agent) => ({ ...agent, status: "blocked", screen })),
        sessions.check(id),
      ),
    needs: Effect.map(sessions.get(id), ({ needs }) => needs),
    typed,
    confirmTimeout: Effect.andThen(TestClock.adjust("9 seconds"), sessions.check(id)),
    state: Effect.map(sessionStore.getSession(id), (session) => executionStateOf(session!)),
    reply: replyOf(id),
    handed: Effect.gen(function* () {
      const session = yield* sessionStore.getSession(id)

      return (yield* inboxStore.handedIn(id, session!.lastExecution!.id)).map(({ text, status }) => [text, status])
    }),
    waiting: Effect.map(inboxStore.undeliveredTo(id), (rows) => rows.map(({ text }) => text)),
    cancellable: Effect.flatMap(inboxStore.undeliveredTo(id), (rows) =>
      Effect.filter(rows, (row) => Effect.map(inboxStore.undelivered(id, row.id), (found) => found !== undefined)),
    ),
  }
})

const otherSession = Effect.gen(function* () {
  const { sessionId } = yield* (yield* Session.Service).run(yield* runInput(yield* makeRepository, "grok"))
  const { environmentId } = yield* SessionStore.Service

  return { type: "session", environmentId, sessionId: SessionId.make(sessionId) } as const
})

const toldAbout = (recipient: string, text: string) =>
  Effect.flatMap(SqlClient.SqlClient, (sql) =>
    sql<{ text: string }>`SELECT text FROM inbox WHERE recipient_session_id = ${recipient}
      AND sender_type = 'vibest' AND instr(text, ${text}) > 0`.pipe(
      Effect.orDie,
      Effect.map((rows) => rows.map((row) => row.text)),
    ),
  )

describe.concurrent("a message typed into a harness", () => {
  test(
    "Grok gets three at a time and the waiting count includes a message sent during the ready wait",
    Effect.gen(function* () {
      const rt = yield* FakeRuntime
      const grok = yield* idleGrok
      const state = yield* grok.checking
      yield* grok.queue("one")
      yield* state.reached

      for (const text of ["two", "three", "four"]) yield* grok.queue(text)
      const ready = yield* grok.checking
      yield* state.release()
      yield* ready.reached
      yield* grok.queue("five")
      yield* ready.release()
      const first = ["one", "two", "three"].map(noticeEnvelope).join("\n\n") + "\n\n2 more messages wait."
      const second = ["four", "five"].map(noticeEnvelope).join("\n\n")

      for (const prompt of [first, second]) {
        yield* untilVirtual(rt.callsTo("send"), (calls) => calls.at(-1)?.text === prompt)
        yield* grok.typed
        yield* grok.reports(prompt)
        yield* grok.ends("done")
      }

      assert.deepStrictEqual(yield* grok.waiting, [])
    }),
    { hooked: ["grok"] },
  )

  test(
    "a report that comes while the runtime still types the message is that message's: it runs past the confirm timeout, and the next message arrives after its end",
    Effect.gen(function* () {
      const grok = yield* idleGrok

      for (const text of ["FIRST LONG", "SECOND LONG"]) {
        const held = yield* grok.held
        yield* grok.send(text)
        yield* held.reached
        yield* grok.reports(text)
        yield* held.release()
        yield* grok.typed
        yield* grok.confirmTimeout
        assert.strictEqual(yield* grok.state, "open")
        yield* grok.ends(`did ${text}`)
        assert.strictEqual(yield* grok.state, "completed")
        assert.strictEqual(yield* grok.reply, `did ${text}`)
        assert.deepStrictEqual(yield* grok.waiting, [])
      }
    }),
    { hooked: ["grok"] },
  )

  test(
    "a report that comes after the confirm timeout takes its message along: it is delivered into the turn that answers it, and the next message arrives",
    Effect.gen(function* () {
      const grok = yield* idleGrok

      yield* grok.take("SLOW")
      yield* grok.confirmTimeout
      assert.strictEqual(yield* grok.state, "not_started")
      assert.deepStrictEqual(yield* grok.waiting, ["SLOW"])
      yield* grok.reports("SLOW")
      yield* grok.ends("did SLOW")
      assert.strictEqual(yield* grok.reply, "did SLOW")
      assert.deepStrictEqual(yield* grok.handed, [["SLOW", "delivered"]])
      assert.deepStrictEqual(yield* grok.waiting, [])

      yield* grok.take("NEXT")
      yield* grok.reports("NEXT")
      yield* grok.ends("did NEXT")
      assert.strictEqual(yield* grok.reply, "did NEXT")
      assert.deepStrictEqual(yield* grok.waiting, [])
    }),
    { hooked: ["grok"] },
  )

  test(
    "a message the harness did not start on is told once to the session that sent it, and to the creator as before; it still counts when the report comes late",
    Effect.gen(function* () {
      const rt = yield* FakeRuntime
      const grok = yield* idleGrok
      const sender = yield* otherSession
      yield* grok.take("FROM ANOTHER", sender)
      yield* grok.confirmTimeout
      yield* grok.check
      assert.strictEqual(yield* grok.state, "not_started")
      const told = yield* toldAbout(sender.sessionId, "FROM ANOTHER")
      assert.lengthOf(told, 1)
      assert.include(told[0], "did not start the execution it was sent")
      assert.lengthOf(yield* sqlNotices(grok.id), 1)

      yield* grok.reports((yield* rt.callsTo("send")).at(-1)!.text!)
      yield* grok.ends("did it")
      assert.deepStrictEqual(
        (yield* grok.handed).map(([, status]) => status),
        ["delivered"],
      )
      assert.lengthOf(yield* toldAbout(sender.sessionId, "FROM ANOTHER"), 1)
    }),
    { hooked: ["grok"] },
  )

  test(
    "a message that woke a harness which reports nothing is told to the session that sent it",
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const sender = yield* otherSession
      const { sessionId: id } = yield* sessions.run(yield* runInput(yield* makeRepository, "grok"))
      const state = Effect.map(sessionStore.getSession(id), (session) => executionStateOf(session!))
      yield* untilVirtual(state, (now) => now === "not_started", "1 second")
      yield* joinVirtual(sessions.stop(id, { type: "user" }))
      yield* sessions.send(id, "WAKE UP", sender)
      const told = yield* untilVirtual(toldAbout(sender.sessionId, "WAKE UP"), (rows) => rows.length > 0, "1 second")
      assert.lengthOf(told, 1)
      assert.include(told[0], "reported nothing to vibest within 60 s")
    }),
    { hooked: ["grok"], promptsIgnored: true },
  )

  test(
    "a report during the turn of a message sent again proves that one only: the first still waits",
    Effect.gen(function* () {
      const grok = yield* idleGrok
      yield* grok.take("GO ON")
      yield* grok.confirmTimeout
      yield* grok.take("GO ON")
      yield* grok.reports("GO ON")
      yield* grok.ends("went on")
      assert.strictEqual(yield* grok.reply, "went on")
      assert.deepStrictEqual(yield* grok.handed, [["GO ON", "delivered"]])
      assert.deepStrictEqual(yield* grok.waiting, ["GO ON"])
    }),
    { hooked: ["grok"] },
  )

  test(
    "a message the harness never reported still waits after another prompt was answered, and cannot be taken back: it was typed",
    Effect.gen(function* () {
      const grok = yield* idleGrok
      yield* grok.take("GONE")
      yield* grok.confirmTimeout
      yield* grok.reports("typed by the person")
      yield* grok.ends("did that")
      assert.strictEqual(yield* grok.reply, "did that")

      yield* grok.take("NEXT")
      yield* grok.reports("NEXT")
      yield* grok.ends("did NEXT")
      assert.deepStrictEqual(yield* grok.handed, [["NEXT", "delivered"]])
      assert.deepStrictEqual(yield* grok.waiting, ["GONE"])
      assert.deepStrictEqual(yield* grok.cancellable, [])
    }),
    { hooked: ["grok"] },
  )

  test(
    "a command the harness does without a report leaves the list with the confirm timeout; any other text with a slash in front still waits",
    Effect.gen(function* () {
      const grok = yield* idleGrok
      yield* grok.take("/compact")
      assert.deepStrictEqual(yield* grok.waiting, ["/compact"])
      yield* grok.confirmTimeout
      assert.strictEqual(yield* grok.state, "completed")
      assert.deepStrictEqual(yield* grok.handed, [["/compact", "delivered"]])
      assert.deepStrictEqual(yield* grok.waiting, [])

      yield* grok.take("/tmp is full")
      yield* grok.confirmTimeout
      assert.strictEqual(yield* grok.state, "not_started")
      assert.deepStrictEqual(yield* grok.waiting, ["/tmp is full"])
    }),
    { hooked: ["grok"] },
  )

  test(
    "Grok says blocked after a turn that failed on its key: the next message is typed once its screen shows the empty input box; blocked after another turn, it waits",
    Effect.gen(function* () {
      const rt = yield* FakeRuntime
      const grok = yield* idleGrok
      yield* grok.take("FIRST")
      yield* grok.reports("FIRST")
      yield* grok.fails("authentication_failed")
      yield* grok.blocked("Waiting for login to complete…")
      yield* grok.send("SECOND")
      yield* TestClock.adjust("5 seconds")
      yield* grok.typed
      assert.deepStrictEqual(yield* grok.waiting, ["SECOND"])
      assert.notStrictEqual((yield* rt.callsTo("send")).at(-1)?.text, "SECOND")
      assert.notStrictEqual(yield* grok.needs, "answer")

      yield* grok.blocked(EMPTY_BOX)
      const calls = yield* untilVirtual(rt.callsTo("send"), (all) => all.at(-1)?.text === "SECOND")
      assert.isTrue(calls.at(-1)?.force)
      yield* grok.typed
      yield* grok.reports("SECOND")
      yield* grok.ends("did SECOND")
      assert.deepStrictEqual(yield* grok.waiting, [])

      yield* grok.blocked(EMPTY_BOX)
      assert.strictEqual(yield* grok.needs, "answer")
      yield* grok.send("THIRD")
      yield* grok.typed
      assert.deepStrictEqual(yield* grok.waiting, ["THIRD"])
      assert.strictEqual((yield* rt.callsTo("send")).at(-1)?.text, "SECOND")
    }),
    { hooked: ["grok"] },
  )

  test(
    "a stop while the harness asks in its terminal takes the question away and, while the same turn still runs, stops that too; not once the turn ended",
    Effect.gen(function* () {
      const rt = yield* FakeRuntime
      const grok = yield* idleGrok

      const status = (now: "working" | "done" | "idle") =>
        rt.updateAgent(grok.id, (agent) => ({ ...agent, status: now }))

      yield* grok.take("ASK")
      yield* grok.reports("ASK")
      yield* grok.blocked("Which wait?")
      const stop = yield* Effect.forkChild(grok.interrupt)
      yield* untilVirtual(grok.keys, (keys) => keys.length === 1)
      yield* TestClock.adjust("1 second")
      assert.deepStrictEqual(yield* grok.keys, [["ctrl+c"]])
      yield* status("working")
      yield* untilVirtual(grok.keys, (keys) => keys.length === 2)
      yield* grok.stopped
      assert.include((yield* Fiber.join(stop)).message, "interrupted")
      assert.strictEqual(yield* grok.state, "interrupted")
      const before = [["ctrl+c"], ["ctrl+c"], ["ctrl+a", "ctrl+k"]]
      assert.deepStrictEqual(yield* grok.keys, before)
      yield* status("idle")
      yield* grok.check

      yield* grok.take("ASK AGAIN")
      yield* grok.reports("ASK AGAIN")
      yield* grok.blocked("Which wait?")
      const late = yield* Effect.forkChild(grok.interrupt)
      yield* untilVirtual(grok.keys, (keys) => keys.length === 4)
      yield* status("done")
      yield* TestClock.adjust("1 second")
      yield* grok.ends("went on")
      yield* Fiber.join(late)
      assert.strictEqual(yield* grok.state, "completed")
      assert.deepStrictEqual(yield* grok.keys, [...before, ["ctrl+c"], ["ctrl+a", "ctrl+k"]])
    }),
    { hooked: ["grok"], interruptIgnored: true },
  )

  test(
    "a message of vibest that the harness never reported waits until a later message is delivered",
    Effect.gen(function* () {
      const grok = yield* idleGrok
      yield* grok.take("GONE", { type: "vibest" })
      yield* grok.confirmTimeout
      assert.strictEqual(yield* grok.state, "not_started")
      assert.lengthOf(yield* grok.waiting, 1)

      yield* grok.take("NEXT")
      yield* grok.reports("NEXT")
      yield* grok.ends("did NEXT")
      assert.deepStrictEqual(yield* grok.handed, [["NEXT", "delivered"]])
      assert.deepStrictEqual(yield* grok.waiting, [])
    }),
    { hooked: ["grok"] },
  )
})
