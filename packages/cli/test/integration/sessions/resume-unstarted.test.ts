import { assert, describe } from "@effect/vitest"
import { harnessArgv, readyCandidates, runInput, sqlNotices, test } from "@vibest/cli/fakes/sessions-helpers"
import { executionStateOf, exitedAt } from "@vibest/core/database/rows"
import { AGY, CLAUDE, GROK, PI, PULLING_PI } from "@vibest/core/fakes/harnesses"
import { replyOf, settled, until, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { opencode } from "@vibest/plugin-harnesses/opencode"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Clock, Effect, Ref } from "effect"
import { TestClock } from "effect/testing"

const PULL_CLAUDE = { ...CLAUDE, delivery: "pull" as const }

const flagValue = (argv: ReadonlyArray<string>, flag: string) => {
  const index = argv.indexOf(flag)

  return index === -1 ? undefined : argv[index + 1]
}

const readyWithoutAccept = (target: string) =>
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const sessionStore = yield* SessionStore.Service
    const original = yield* Ref.get(runtime.onStarted)
    yield* Ref.set(runtime.onStarted, (session, launch) =>
      session === target
        ? Effect.flatMap(Clock.currentTimeMillis, (at) => Effect.asVoid(sessionStore.patchLive(session, { ready: at })))
        : original(session, launch),
    )

    return original
  })

describe.concurrent("reopening a session whose first turn never began", () => {
  test(
    "F248: Claude handoff whose first turn never begins (LAUNCH_NOT_SENT) and is stopped opens a fresh conversation with the handoff notice once and waiting messages after, and a later stop resumes the started conversation",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const inbox = yield* Inbox.Service
      const repo = yield* makeRepository
      yield* runtime.seedAgent("test/coord")

      const { sessionId: id } = yield* sessions.run({ ...(yield* runInput(repo, "agy")), prompt: "build the feature" })
      yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
      yield* writeEnd(id, "agy", { conversationId: "agy-conv-1", text: "first part done" })
      yield* runtime.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      yield* sessions.stop(id, { type: "user" })
      yield* settled

      yield* TestClock.adjust("1 second")
      yield* sessions.handoff(id, { harness: "claude" }, { type: "user" })

      const original = yield* readyWithoutAccept(id)
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "continue after handoff")

      const firstClaude = yield* until(runtime.callsTo("open"), (calls) =>
        calls.some((call) => harnessArgv(call.argv)[0] === "claude"),
      )

      const firstArgv = harnessArgv(firstClaude.at(-1)!.argv)
      const firstId = flagValue(firstArgv, "--session-id")
      assert.isDefined(firstId)
      assert.isUndefined(flagValue(firstArgv, "--resume"))
      assert.include(firstArgv.at(-1)!, "handed over to you from agy")
      assert.include(firstArgv.at(-1)!, "build the feature")
      assert.include(firstArgv.at(-1)!, "first part done")

      yield* until(sessionStore.getSession(id), (row) => row?.process?.readyAt !== null)
      const failedLaunch = (yield* sessionStore.openExecution(id))!
      const failedProcess = (yield* sessionStore.currentProcessId(id))!

      yield* integration.executionEnd(
        { id, harness: "claude", process: failedProcess },
        JSON.stringify({
          type: "execution.end",
          reply: "",
          failure: "Claude Code did not start its first message within 45 s; it may still stand in its input field",
          executionId: failedLaunch,
        }),
      )
      yield* untilVirtual(sessions.inMemory, (memory) => memory.locks === 0)
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "failed")
      assert.isFalse(yield* sessionStore.canResumeConversation(id, firstId!))
      assert.isUndefined(yield* sessionStore.conversationOf(id, "claude", null))

      const failureNotices = (yield* sqlNotices(id)).filter(
        (text) => text.includes("did not start its first message") || text.includes("reported nothing to vibest"),
      )

      assert.lengthOf(failureNotices, 1)

      assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)
      yield* Ref.set(runtime.onStarted, original)
      const beforeSecond = (yield* runtime.callsTo("open")).length
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "retry after stop")

      const secondCalls = yield* until(runtime.callsTo("open"), (calls) => calls.length > beforeSecond)
      const secondArgv = harnessArgv(secondCalls.at(-1)!.argv)
      const secondId = flagValue(secondArgv, "--session-id")
      assert.isDefined(secondId)
      assert.notStrictEqual(secondId, firstId)
      assert.isUndefined(flagValue(secondArgv, "--resume"))
      assert.include(secondArgv.at(-1)!, "handed over to you from agy")
      assert.include(secondArgv.at(-1)!, "build the feature")
      assert.notInclude(secondArgv.at(-1)!, "retry after stop")

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.id ?? 0) > failedProcess && (row?.process?.placedAt ?? null) !== null,
      )
      const open = yield* until(sessionStore.openExecution(id), (execution) => execution !== undefined)
      const secondProcess = (yield* sessionStore.currentProcessId(id))!
      yield* integration.executionEnd(
        { id, harness: "claude", process: secondProcess },
        JSON.stringify({ type: "execution.end", reply: "handoff absorbed", executionId: open }),
      )
      assert.strictEqual(yield* replyOf(id), "handoff absorbed")
      assert.isTrue(yield* sessionStore.canResumeConversation(id, secondId!))

      const waiting = yield* inbox.take(id, secondProcess)
      assert.isDefined(waiting)
      assert.notInclude(waiting!.content, "handed over to you")
      assert.include(waiting!.content, "continue after handoff")
      assert.include(waiting!.content, "retry after stop")
      const turn2 = (yield* sessionStore.acceptClaim(id, waiting!.messageIds))!
      yield* integration.executionEnd(
        { id, harness: "claude", process: secondProcess },
        JSON.stringify({ type: "execution.end", reply: "continued", executionId: turn2 }),
      )

      assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)
      const beforeThird = (yield* runtime.callsTo("open")).length
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "normal resume after started turn")

      const thirdCalls = yield* until(runtime.callsTo("open"), (calls) => calls.length > beforeThird)
      const thirdArgv = harnessArgv(thirdCalls.at(-1)!.argv)
      assert.strictEqual(flagValue(thirdArgv, "--resume"), secondId)
      assert.isUndefined(flagValue(thirdArgv, "--session-id"))
      assert.include(thirdArgv.at(-1)!, "normal resume after started turn")
    }),
    { harnesses: [AGY, PULL_CLAUDE, PI], hooked: ["agy", "claude", "pi"] },
  )

  test(
    "Claude child whose first turn never started and is stopped opens a new conversation with its original task once and waiting messages after",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const inbox = yield* Inbox.Service
      const repo = yield* makeRepository
      yield* runtime.seedAgent("test/coord")

      const original = yield* Ref.get(runtime.onStarted)
      yield* Ref.set(runtime.onStarted, (session, launch) =>
        launch?.harness === "claude"
          ? Effect.flatMap(Clock.currentTimeMillis, (at) =>
              Effect.asVoid(sessionStore.patchLive(session, { ready: at })),
            )
          : original(session, launch),
      )

      const { sessionId: id } = yield* sessions.run({ ...(yield* runInput(repo, "claude")), prompt: "original task" })
      yield* untilVirtual(
        sessionStore.getSession(id),
        (row) => (row ? executionStateOf(row) : undefined) === "not_started",
        "1 second",
      )

      const firstArgv = harnessArgv((yield* runtime.callsTo("open")).at(-1)!.argv)
      const firstId = flagValue(firstArgv, "--session-id")
      assert.isDefined(firstId)
      assert.isFalse(yield* sessionStore.canResumeConversation(id, firstId!))

      assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)
      yield* Ref.set(runtime.onStarted, original)
      const beforeSecond = (yield* runtime.callsTo("open")).length
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "follow-up message")

      const secondCalls = yield* until(runtime.callsTo("open"), (calls) => calls.length > beforeSecond)
      const secondArgv = harnessArgv(secondCalls.at(-1)!.argv)
      const secondId = flagValue(secondArgv, "--session-id")
      assert.isDefined(secondId)
      assert.notStrictEqual(secondId, firstId)
      assert.isUndefined(flagValue(secondArgv, "--resume"))
      assert.include(secondArgv.at(-1)!, "original task")
      assert.notInclude(secondArgv.at(-1)!, "follow-up message")

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.id ?? 0) >= 2 && (row?.process?.placedAt ?? null) !== null,
      )
      const open = yield* until(sessionStore.openExecution(id), (execution) => execution !== undefined)
      const process = (yield* sessionStore.currentProcessId(id))!
      yield* integration.executionEnd(
        { id, harness: "claude", process },
        JSON.stringify({ type: "execution.end", reply: "task done", executionId: open }),
      )

      const next = yield* inbox.take(id, process)
      assert.isDefined(next)
      assert.include(next!.content, "follow-up message")
    }),
    { harnesses: [PULL_CLAUDE, PI], hooked: ["claude", "pi"] },
  )

  test(
    "pressing Enter on a timed-out Claude launch prompt rebinds and delivers the original task so Stop + send sends only the new message",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const repo = yield* makeRepository
      yield* runtime.seedAgent("test/coord")

      const original = yield* Ref.get(runtime.onStarted)
      yield* Ref.set(runtime.onStarted, (session, launch) =>
        launch?.harness === "claude"
          ? Effect.flatMap(Clock.currentTimeMillis, (at) =>
              Effect.asVoid(sessionStore.patchLive(session, { ready: at })),
            )
          : original(session, launch),
      )

      const { sessionId: id } = yield* sessions.run({ ...(yield* runInput(repo, "claude")), prompt: "original task" })

      const firstOpen = yield* until(runtime.callsTo("open"), (calls) =>
        calls.some((call) => harnessArgv(call.argv)[0] === "claude"),
      )

      const firstArgv = harnessArgv(firstOpen.at(-1)!.argv)
      const firstId = flagValue(firstArgv, "--session-id")
      const firstPrompt = firstArgv.at(-1)!
      assert.isDefined(firstId)
      assert.include(firstPrompt, "original task")

      yield* until(sessionStore.getSession(id), (row) => row?.process?.readyAt !== null)
      const failedLaunch = (yield* sessionStore.openExecution(id))!
      const failedProcess = (yield* sessionStore.currentProcessId(id))!

      yield* integration.executionEnd(
        { id, harness: "claude", process: failedProcess },
        JSON.stringify({
          type: "execution.end",
          reply: "",
          failure: "Claude Code did not start its first message within 45 s; it may still stand in its input field",
          executionId: failedLaunch,
        }),
      )
      yield* untilVirtual(sessions.inMemory, (memory) => memory.locks === 0)

      yield* integration.prompt(
        { id, harness: "claude", process: failedProcess },
        JSON.stringify({ type: "input", text: firstPrompt }),
      )
      yield* integration.executionEnd(
        { id, harness: "claude", process: failedProcess },
        JSON.stringify({ type: "execution.end", reply: "finished after enter" }),
      )
      assert.strictEqual(yield* replyOf(id), "finished after enter")
      assert.isTrue(yield* sessionStore.canResumeConversation(id, firstId!))

      assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)
      yield* Ref.set(runtime.onStarted, original)
      const beforeSecond = (yield* runtime.callsTo("open")).length
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "only the new message")

      const secondCalls = yield* until(runtime.callsTo("open"), (calls) => calls.length > beforeSecond)
      const secondArgv = harnessArgv(secondCalls.at(-1)!.argv)
      assert.strictEqual(flagValue(secondArgv, "--resume"), firstId)
      assert.isUndefined(flagValue(secondArgv, "--session-id"))
      assert.include(secondArgv.at(-1)!, "only the new message")
      assert.notInclude(secondArgv.at(-1)!, "original task")
    }),
    { harnesses: [PULL_CLAUDE, PI], hooked: ["claude", "pi"] },
  )

  test(
    "Grok session whose first turn ended not_started opens a fresh conversation (-s, not -r) with its task and waiting messages after stop",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* runtime.seedAgent("test/coord")

      const { sessionId: id } = yield* sessions.run({ ...(yield* runInput(repo, "grok")), prompt: "grok task" })
      yield* untilVirtual(
        sessionStore.getSession(id),
        (row) => (row ? executionStateOf(row) : undefined) === "not_started",
        "1 second",
      )

      const firstArgv = harnessArgv((yield* runtime.callsTo("open")).at(-1)!.argv)
      const firstId = flagValue(firstArgv, "-s")
      assert.isDefined(firstId)
      assert.isFalse(yield* sessionStore.canResumeConversation(id, firstId!))

      assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)
      yield* Ref.set(runtime.onStarted, (session, launch) =>
        Effect.gen(function* () {
          const at = yield* Clock.currentTimeMillis
          yield* sessionStore.patchLive(session, { ready: at })

          if (launch?.harness === "grok") yield* sessionStore.startObserved(session, "grok task", at)
        }),
      )

      const beforeSecond = (yield* runtime.callsTo("open")).length
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "after grok stop")

      const secondCalls = yield* until(runtime.callsTo("open"), (calls) => calls.length > beforeSecond)
      const secondArgv = harnessArgv(secondCalls.at(-1)!.argv)
      const secondId = flagValue(secondArgv, "-s")
      assert.isDefined(secondId)
      assert.notStrictEqual(secondId, firstId)
      assert.isUndefined(flagValue(secondArgv, "-r"))
      assert.include(secondArgv.at(-1)!, "grok task")

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.id ?? 0) >= 2 && (row?.process?.placedAt ?? null) !== null,
      )
      yield* writeEnd(id, "grok", { text: "grok finished task" })
      yield* runtime.endExecution(id)
      yield* sessions.check(id)
      yield* untilVirtual(runtime.callsTo("send"), (calls) =>
        calls.some((call) => call.text?.includes("after grok stop") === true),
      )
    }),
    { harnesses: [GROK, PI], hooked: ["grok", "pi"], promptsIgnored: true },
  )

  test(
    "OpenCode session whose first turn never started opens a fresh session without resume: true in OPENCODE_CONFIG_CONTENT",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* runtime.seedAgent("test/coord")

      const original = yield* Ref.get(runtime.onStarted)
      yield* Ref.set(runtime.onStarted, (session, launch) =>
        launch?.harness === "opencode"
          ? Effect.flatMap(Clock.currentTimeMillis, (at) =>
              Effect.asVoid(sessionStore.patchLive(session, { ready: at })),
            )
          : original(session, launch),
      )

      const { sessionId: id } = yield* sessions.run({ ...(yield* runInput(repo, "opencode")), prompt: "opencode task" })
      yield* untilVirtual(
        sessionStore.getSession(id),
        (row) => (row ? executionStateOf(row) : undefined) === "not_started",
        "1 second",
      )

      const firstOpen = (yield* runtime.callsTo("open")).at(-1)!
      const firstSession = flagValue(harnessArgv(firstOpen.argv), "--session")
      assert.isDefined(firstSession)

      assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)
      yield* Ref.set(runtime.onStarted, original)
      const beforeSecond = (yield* runtime.callsTo("open")).length
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "after opencode stop")

      const secondCalls = yield* until(runtime.callsTo("open"), (calls) => calls.length > beforeSecond)
      const secondOpen = secondCalls.at(-1)!
      const secondArgv = harnessArgv(secondOpen.argv)
      const secondSession = flagValue(secondArgv, "--session")
      assert.isDefined(secondSession)
      assert.notStrictEqual(secondSession, firstSession)
      assert.include(secondArgv.at(-1)!, "opencode task")

      const config = JSON.parse(secondOpen.env.OPENCODE_CONFIG_CONTENT ?? "{}") as {
        plugins?: ReadonlyArray<{ options?: { resume?: boolean } }>
      }

      assert.isUndefined(config.plugins?.[0]?.options?.resume)
    }),
    { harnesses: [opencode, PI], hooked: ["opencode", "pi"] },
  )

  test(
    "Pi handoff whose conversation never started is treated as a fresh handoff (handed over, new UUID) when handed to again",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* runtime.seedAgent("test/coord")

      const { sessionId: id } = yield* sessions.run({ ...(yield* runInput(repo, "grok")), prompt: "start on grok" })
      yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
      yield* writeEnd(id, "grok", { text: "grok done" })
      yield* runtime.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      yield* sessions.stop(id, { type: "user" })
      yield* settled

      yield* TestClock.adjust("1 second")
      yield* sessions.handoff(id, { harness: PULLING_PI.id }, { type: "user" })

      const original = yield* readyWithoutAccept(id)
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "wake pi")

      const firstPiCalls = yield* until(runtime.callsTo("open"), (calls) =>
        calls.some((call) => harnessArgv(call.argv)[0] === "pi"),
      )

      const firstPiId = flagValue(harnessArgv(firstPiCalls.at(-1)!.argv), "--session-id")
      assert.isDefined(firstPiId)
      yield* untilVirtual(
        sessionStore.getSession(id),
        (row) => (row ? executionStateOf(row) : undefined) === "not_started",
        "1 second",
      )

      assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)
      assert.isUndefined(yield* sessionStore.conversationOf(id, PULLING_PI.id, null))

      yield* Ref.set(runtime.onStarted, original)
      yield* readyCandidates
      yield* TestClock.adjust("1 second")
      yield* sessions.handoff(id, { harness: "grok" }, { type: "user" })
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "back on grok")
      yield* until(
        sessionStore.getSession(id),
        (row) => row?.process?.harness === "grok" && exitedAt(row) === null && (row.process.placedAt ?? null) !== null,
      )
      yield* writeEnd(id, "grok", { text: "grok round 2" })
      yield* runtime.endExecution(id)
      yield* sessions.check(id)
      yield* settled

      const beforeSecondPi = (yield* runtime.callsTo("open")).length
      yield* TestClock.adjust("1 second")
      const done = yield* sessions.handoff(id, { harness: PULLING_PI.id }, { type: "user" })
      assert.notInclude(done.message, "resuming its earlier conversation")

      const secondPiCalls = yield* until(runtime.callsTo("open"), (calls) => calls.length > beforeSecondPi)
      const secondPiId = flagValue(harnessArgv(secondPiCalls.at(-1)!.argv), "--session-id")
      assert.isDefined(secondPiId)
      assert.notStrictEqual(secondPiId, firstPiId)

      const notice = (yield* (yield* InboxStore.Service).pendingInbox(id)).filter((row) => row.handoff).at(-1)?.text
      assert.isDefined(notice)
      assert.include(notice!, "handed over to you")
      assert.notInclude(notice!, "handed back to you")
    }),
    { harnesses: [GROK, PULLING_PI, PI], hooked: ["grok", PULLING_PI.id, "pi"] },
  )

  test(
    "agy session (F177) whose first turn never started and never reported a conversation id can start again with its task and waiting messages",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* runtime.seedAgent("test/coord")

      const { sessionId: id } = yield* sessions.run({ ...(yield* runInput(repo, "agy")), prompt: "agy task" })
      yield* untilVirtual(
        sessionStore.getSession(id),
        (row) => (row ? executionStateOf(row) : undefined) === "not_started",
        "1 second",
      )
      assert.isNull((yield* sessionStore.getSession(id))!.process?.harnessSessionId ?? null)
      assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)

      yield* Ref.set(runtime.onStarted, (session, launch) =>
        Effect.gen(function* () {
          const at = yield* Clock.currentTimeMillis
          const process = yield* sessionStore.patchLive(session, { ready: at })

          if (launch?.harness === "agy" && process !== undefined) {
            const open = yield* sessionStore.launchExecution(session, process)

            if (open !== undefined) yield* sessionStore.acceptExecution(session, open)
          }
        }),
      )

      const beforeSecond = (yield* runtime.callsTo("open")).length
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "retry agy")

      const secondCalls = yield* until(runtime.callsTo("open"), (calls) => calls.length > beforeSecond)
      const secondArgv = harnessArgv(secondCalls.at(-1)!.argv)
      assert.strictEqual(secondArgv[0], "agy")
      assert.isUndefined(flagValue(secondArgv, "--conversation"))
      assert.include(secondArgv.at(-1)!, "agy task")

      yield* until(
        sessionStore.getSession(id),
        (row) => (row?.process?.id ?? 0) >= 2 && (row?.process?.placedAt ?? null) !== null,
      )
      yield* untilVirtual(sessions.inMemory, (memory) => memory.locks === 0)
      yield* writeEnd(id, "agy", { conversationId: "agy-conv-2", text: "agy succeeded" })
      yield* runtime.endExecution(id)
      yield* sessions.check(id)
      yield* untilVirtual(runtime.callsTo("send"), (calls) =>
        calls.some((call) => call.text?.includes("retry agy") === true),
      )
    }),
    { harnesses: [AGY, PI], hooked: ["agy", "pi"], promptsIgnored: true },
  )
})
