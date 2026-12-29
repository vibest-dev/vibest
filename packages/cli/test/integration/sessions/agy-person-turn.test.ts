import { assert, describe } from "@effect/vitest"
import { idleSession, runInput, runWorking, test } from "@vibest/cli/fakes/sessions-helpers"
import { executionStateOf } from "@vibest/core/database/rows"
import { projectOf } from "@vibest/core/fakes/directory"
import { AGY, PI } from "@vibest/core/fakes/harnesses"
import { replyOf, until, untilVirtual } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { CONFIRM_TIMEOUT } from "@vibest/core/session/typed"
import { agy } from "@vibest/plugin-harnesses"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { Clock, Duration, Effect, Fiber, FileSystem, Ref } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const agyLog = { text: "" }

const waitsForFlags = agy(
  FileSystem.makeNoop({ readFileString: () => Effect.sync(() => agyLog.text) }),
).takesFirstMessage!

const INPUT_BOX = `${"─".repeat(60)}\n>\n${"─".repeat(60)}\n? for shortcuts`

describe.concurrent("agy person turn", () => {
  test(
    "agy runs no hook before its feature flags are there: the first message is not in the launch argv, and is typed once agy's log says they arrived",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const { sessionId: id } = yield* sessions.run(yield* runInput(yield* makeRepository, "agy"))
      const [opened] = yield* until(herdr.callsTo("open"), (calls) => calls.length > 0)

      const typed = Effect.map(herdr.callsTo("send"), (calls) =>
        calls.filter((call) => call.text?.includes("do it") === true),
      )

      assert.notInclude(opened!.argv.join(" "), "do it")
      yield* TestClock.adjust("5 seconds")
      assert.lengthOf(yield* typed, 0)
      agyLog.text = "I1226 04:03:34.978764 206 experiment_manager.go:118] Experiments refreshed after login"
      yield* untilVirtual(typed, (calls) => calls.length > 0)
      yield* integration.prompt(
        { id, harness: AGY.id },
        JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }),
      )
      assert.isTrue(yield* sessionStore.executionTaken(id))
      yield* TestClock.adjust("5 seconds")
      assert.lengthOf(yield* typed, 1)
    }),
    { harnesses: [{ ...AGY, takesFirstMessage: waitsForFlags }], screen: INPUT_BOX },
  )

  test(
    "agy with no status: a person turn's prompt hook without text opens an execution, a queued message waits for its end hook and is then typed",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const terminal = "test/agy-person"
      yield* herdr.seedAgent(terminal)
      yield* herdr.updateAgent(terminal, (a) => ({ ...a, status: "unknown", registerPrompt: false }))

      const { sessionId: id } = yield* sessionStore.startRoot(
        yield* projectOf(yield* makeRepository),
        "agy",
        { runtime: RUNTIME, target: { id: terminal } },
        { agent: "coordinator" },
      )

      const who = { id, harness: AGY.id }
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 1 }))
      const opened = yield* sessionStore.openExecution(id)
      assert.strictEqual(opened, 1)

      const typed = Effect.map(herdr.callsTo("send"), (calls) =>
        calls.some((c) => c.terminal === terminal && c.text?.includes("queued for agy") === true),
      )

      yield* sessions.send(id, "queued for agy")

      for (let i = 0; i < 20; i++) yield* untilVirtual(Effect.succeed(0), () => true)
      assert.isFalse(yield* typed)
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
      yield* untilVirtual(typed, (sent) => sent)
    }),
  )

  test(
    "agy with no status: a message vibest typed is started by the textless prompt hook, stays open past the confirm timeout and is completed by Stop with its reply",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const terminal = "test/agy-typed"
      yield* herdr.seedAgent(terminal)
      yield* herdr.updateAgent(terminal, (a) => ({ ...a, status: "unknown", registerPrompt: false }))

      const { sessionId: id } = yield* sessionStore.startRoot(
        yield* projectOf(yield* makeRepository),
        "agy",
        { runtime: RUNTIME, target: { id: terminal } },
        { agent: "coordinator" },
      )

      yield* sessionStore.patchLive(id, { ready: yield* Clock.currentTimeMillis })
      yield* sessions.send(id, "typed by vibest")
      yield* untilVirtual(herdr.callsTo("send"), (calls) =>
        calls.some((c) => c.terminal === terminal && c.text?.includes("typed by vibest") === true),
      )
      const typed = (yield* until(sessionStore.openExecution(id), (open) => open !== undefined))!
      const who = { id, harness: AGY.id }
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
      yield* TestClock.adjust(Duration.millis(Duration.toMillis(CONFIRM_TIMEOUT) + 5_000))
      yield* sessions.check(id)
      assert.strictEqual(yield* sessionStore.openExecution(id), typed)
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop", text: "agy's reply" }))
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
      assert.strictEqual(yield* replyOf(id), "agy's reply")
    }),
  )

  test(
    "agy: a start reported while the runtime still answers the send starts that execution",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const terminal = "test/agy-early"
      yield* herdr.seedAgent(terminal)
      yield* herdr.updateAgent(terminal, (a) => ({ ...a, status: "unknown", registerPrompt: false }))

      const { sessionId: id } = yield* sessionStore.startRoot(
        yield* projectOf(yield* makeRepository),
        "agy",
        { runtime: RUNTIME, target: { id: terminal } },
        { agent: "coordinator" },
      )

      yield* sessionStore.patchLive(id, { ready: yield* Clock.currentTimeMillis })
      const held = yield* herdr.hold("send", terminal)
      yield* sessions.send(id, "typed by vibest")
      yield* held.reached
      const typed = yield* sessionStore.openExecution(id)
      assert.isDefined(typed)
      const turn = JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 })
      yield* integration.prompt({ id, harness: AGY.id }, turn)
      yield* held.release()
      yield* TestClock.adjust(Duration.millis(Duration.toMillis(CONFIRM_TIMEOUT) + 5_000))
      yield* sessions.check(id)
      assert.strictEqual(yield* sessionStore.openExecution(id), typed)
    }),
  )

  test(
    "agy: while its first pages wait for the person the first message stays open, and it starts when agy does",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const terminal = "test/agy-pages"
      yield* herdr.seedAgent(terminal)
      yield* herdr.updateAgent(terminal, (a) => ({ ...a, status: "blocked", registerPrompt: false }))

      const { sessionId: id } = yield* sessionStore.startRoot(
        yield* projectOf(yield* makeRepository),
        "agy",
        { runtime: RUNTIME, target: { id: terminal } },
        { agent: "coordinator" },
      )

      const { execution: first } = yield* sessionStore.startExecution(id, yield* Clock.currentTimeMillis)

      for (let i = 0; i < 4; i++) {
        yield* TestClock.adjust("5 seconds")
        yield* sessions.check(id)
      }

      yield* herdr.updateAgent(terminal, (a) => ({ ...a, status: "working" }))
      yield* sessions.check(id)
      assert.strictEqual(yield* sessionStore.openExecution(id), first)
      const who = { id, harness: AGY.id }
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop", text: "agy's reply" }))
      const last = yield* sessionStore.latestReply(id)
      assert.strictEqual(last?.executionId, first)
      assert.strictEqual(last?.outcome, "completed")
    }),
  )

  test(
    "agy: after an Esc (no hook) the person's next prompt ends the open execution interrupted with no reply and starts a new one, which the next Stop completes",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const sql = yield* SqlClient.SqlClient
      const terminal = "test/agy-esc"
      yield* herdr.seedAgent(terminal)
      yield* herdr.updateAgent(terminal, (a) => ({ ...a, status: "unknown", registerPrompt: false }))

      const { sessionId: id } = yield* sessionStore.startRoot(
        yield* projectOf(yield* makeRepository),
        "agy",
        { runtime: RUNTIME, target: { id: terminal } },
        { agent: "coordinator" },
      )

      const who = { id, harness: AGY.id }
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 1 }))
      assert.strictEqual(yield* sessionStore.openExecution(id), 1)
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
      assert.strictEqual(yield* sessionStore.openExecution(id), 2)
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop", text: "the second reply" }))

      assert.deepStrictEqual(
        yield* sql<{ id: number; outcome: string; reply: string | null }>`SELECT id, outcome, reply FROM execution
          WHERE session_id = ${id} ORDER BY id`,
        [
          { id: 1, outcome: "interrupted", reply: null },
          { id: 2, outcome: "completed", reply: "the second reply" },
        ],
      )
    }),
  )

  test(
    "agy reports no stop: vibest interrupt ends the execution interrupted when the screen shows it, and the message that waited is typed",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const integration = yield* Integration.Service
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, "agy")
      const turn = JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 })
      yield* integration.prompt({ id, harness: AGY.id }, turn)
      const open = yield* sessionStore.openExecution(id)
      yield* sessions.send(id, "sent while it worked")
      yield* sessions.interrupt(id)
      const last = yield* sessionStore.latestReply(id)
      assert.strictEqual(last?.executionId, open)
      assert.strictEqual(last?.outcome, "interrupted")
      yield* untilVirtual(herdr.callsTo("send"), (calls) =>
        calls.some((c) => c.text?.includes("sent while it worked") === true),
      )
    }),
    { screen: "  ⎿  Interrupted · What should Antigravity CLI do instead?" },
  )

  test(
    "agy's terminal goes on saying working while a command runs in its background: a message waits for the end of the turn, not of the command",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const integration = yield* Integration.Service
      const { id, sessions } = yield* runWorking(yield* makeRepository, "agy")
      yield* herdr.updateAgent(id, (a) => ({ ...a, status: "working", registerPrompt: false }))
      const who = { id, harness: AGY.id }
      const starts = integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
      const ends = integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))

      const typed = (text: string) =>
        Effect.map(herdr.callsTo("send"), (calls) => calls.some((c) => c.text?.includes(text) === true))

      yield* starts
      yield* sessions.send(id, "sent during the turn")

      for (let i = 0; i < 20; i++) yield* untilVirtual(Effect.succeed(0), () => true)
      assert.isFalse(yield* typed("sent during the turn"))
      yield* ends
      yield* untilVirtual(typed("sent during the turn"), (sent) => sent)
      yield* starts
      yield* ends
      yield* sessions.send(id, "sent beside the command")
      yield* untilVirtual(typed("sent beside the command"), (sent) => sent)
    }),
  )

  test(
    "agy's terminal goes on saying working while a command runs in its background: the session says so only during a turn",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const integration = yield* Integration.Service
      const { id, sessions } = yield* runWorking(yield* makeRepository, "agy")
      const who = { id, harness: AGY.id }
      const starts = integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
      const ends = integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
      const says = Effect.map(sessions.lastStatus(id), (told) => told?.status)

      const terminalSays = (status: "working" | "blocked") =>
        herdr.updateAgent(id, (a) => ({ ...a, status, registerPrompt: false })).pipe(Effect.andThen(sessions.check(id)))

      yield* starts
      yield* terminalSays("working")
      assert.strictEqual(yield* says, "working")
      yield* ends
      assert.strictEqual(yield* says, "idle")
      yield* sessions.check(id)
      assert.strictEqual(yield* says, "idle")
      yield* starts
      assert.strictEqual(yield* says, "working")
      yield* ends
      yield* terminalSays("blocked")
      assert.strictEqual(yield* says, "blocked")
    }),
  )

  test(
    "agy goes on after the Esc: its screen shows no stop, so vibest interrupt leaves the execution open",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const integration = yield* Integration.Service
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, "agy")
      const turn = JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 })
      yield* integration.prompt({ id, harness: AGY.id }, turn)
      const open = yield* sessionStore.openExecution(id)
      const stop = yield* Effect.forkChild(sessions.interrupt(id))
      yield* untilVirtual(herdr.callsTo("send"), (calls) => calls.some((c) => c.keys?.includes("esc") === true))
      yield* TestClock.adjust("11 seconds")
      assert.include((yield* Fiber.join(stop)).message, "did not confirm the interrupt")
      assert.strictEqual(yield* sessionStore.openExecution(id), open)
    }),
    { screen: "● Running (sleep 120)" },
  )

  const slowFlagsLog = { text: "" }

  const waitsPastTwenty = agy(
    FileSystem.makeNoop({ readFileString: () => Effect.sync(() => slowFlagsLog.text) }),
  ).takesFirstMessage!

  test(
    "handoff to agy waits past 20 s for feature flags and keeps its first execution open past the confirm timeout",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const integration = yield* Integration.Service
      const { id, sessions, sessionStore } = yield* idleSession(yield* makeRepository)
      const beforeSends = (yield* herdr.callsTo("send")).length
      const handing = yield* Effect.forkChild(sessions.handoff(id, { harness: "agy" }, { type: "user" }))
      yield* until(herdr.callsTo("open"), (calls) => calls.length >= 2)
      yield* TestClock.adjust("500 millis")

      for (let i = 0; i < 6; i++) yield* TestClock.adjust("5 seconds")
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harness, "pi")

      yield* Ref.set(herdr.skipPromptUpdates, 1)
      slowFlagsLog.text = "I1226 04:03:34.978764 206 experiment_manager.go:118] Experiments refreshed after login"
      yield* TestClock.adjust("1 second")
      yield* Fiber.join(handing)
      yield* untilVirtual(herdr.callsTo("send"), (calls) => calls.length > beforeSends)

      const execution = (yield* until(sessionStore.openExecution(id), (open) => open !== undefined))!
      yield* TestClock.adjust("20 seconds")
      yield* sessions.check(id)
      assert.strictEqual(yield* sessionStore.openExecution(id), execution)
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")

      const process = yield* sessionStore.currentProcessId(id)
      const who = { id, harness: AGY.id, process }

      yield* integration.prompt(
        who,
        JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0, conversationId: "conv-handoff" }),
      )
      assert.isTrue(yield* sessionStore.executionTaken(id))
      assert.strictEqual(yield* sessionStore.openExecution(id), execution)
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop", text: "handoff done" }))
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
      assert.strictEqual(yield* replyOf(id), "handoff done")
      assert.strictEqual((yield* sessionStore.getSession(id))!.process?.harnessSessionId, "conv-handoff")
    }),
    { harnesses: [PI, { ...AGY, takesFirstMessage: waitsPastTwenty }], hooked: ["pi", "agy"], screen: INPUT_BOX },
  )

  test(
    "agy: a late PreInvocation after not_started reopens that execution, clears the failure, and completes on Stop",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const integration = yield* Integration.Service
      const { id, sessions, sessionStore, inboxStore } = yield* runWorking(yield* makeRepository, "agy")
      const process = yield* sessionStore.currentProcessId(id)
      const who = { id, harness: AGY.id, process }
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0 }))
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop", text: "first reply" }))
      yield* herdr.updateAgent(id, (a) => ({ ...a, registerPrompt: false }))

      yield* sessions.send(id, "slow turn")
      yield* untilVirtual(herdr.callsTo("send"), (calls) =>
        calls.some((call) => call.text?.includes("slow turn") === true),
      )
      const missed = (yield* until(sessionStore.openExecution(id), (open) => open !== undefined))!
      yield* TestClock.adjust("9 seconds")
      yield* sessions.check(id)
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "not_started")
      assert.strictEqual((yield* sessions.get(id)).state, "open")

      yield* integration.prompt(
        who,
        JSON.stringify({ hookEventName: "PreInvocation", invocationNum: 0, conversationId: "conv-late" }),
      )
      assert.strictEqual(yield* sessionStore.openExecution(id), missed)
      const running = yield* sessions.get(id)
      assert.strictEqual(running.state, "running")
      assert.strictEqual(running.execution?.executionId, missed)
      assert.isNull(running.execution?.outcome)
      assert.isNull(running.needs)

      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop", text: "late answer" }))
      const completed = yield* sessions.get(id)
      assert.strictEqual(completed.execution?.executionId, missed)
      assert.strictEqual(completed.execution?.outcome, "completed")
      assert.strictEqual(yield* replyOf(id), "late answer")
      assert.deepStrictEqual(
        (yield* inboxStore.handedIn(id, missed)).map(({ text, status }) => [text, status]),
        [["slow turn", "delivered"]],
      )
      assert.deepStrictEqual(yield* inboxStore.undeliveredTo(id), [])
    }),
    { hooked: ["agy"] },
  )
})
