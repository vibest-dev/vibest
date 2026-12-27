import { assert, describe } from "@effect/vitest"
import {
  rootOfProject,
  idleSession,
  inboxWithStatus,
  nextProcess,
  sessionWorktree,
  runInput,
  runWorking,
  test,
  sqlNotices,
} from "@vibest/cli/fakes/sessions-helpers"
import { executionStateOf, exitedAt } from "@vibest/core/database/rows"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { FakeProcesses } from "@vibest/core/fakes/fake-processes"
import {
  atMostEntryTracked,
  replyOf,
  settleEntry,
  settled,
  until,
  untilVirtual,
  writeEnd,
} from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { InboxStore } from "@vibest/core/inbox/store"
import { Session } from "@vibest/core/session"
import { Delivery } from "@vibest/core/session/delivery"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { Environment } from "@vibest/schema/environment"
import { SessionId } from "@vibest/schema/id"
import { Effect, Fiber, Ref } from "effect"
import { TestClock } from "effect/testing"

const harnessExited = (id: SessionId) =>
  Effect.gen(function* () {
    yield* (yield* FakeRuntime).updateAgent(id, (a) => ({ ...a, alive: false }))
    const pid = (yield* (yield* SessionStore.Service).getSession(id))?.process?.pid

    if (pid !== undefined && pid !== null) yield* (yield* FakeProcesses).set(pid, "exited")
  })

describe.concurrent("Session", () => {
  test(
    "a session's in-memory flags, lock and live status go once it ends; resumed, its next execution ends as any execution does; archived, they go again with no check of its own",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore, entryId } = yield* runWorking(yield* makeRepository)
      yield* settleEntry(sessions, entryId)
      const entryStatuses = (yield* (yield* SessionLive.Service).size).statuses - 1
      assert.deepInclude(yield* sessions.inMemory, { tracked: 2, locks: 0 })
      assert.strictEqual((yield* (yield* SessionLive.Service).size).statuses, entryStatuses + 1)
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      yield* Effect.all([sessions.check(id), sessions.check(id), sessions.check(id)], { concurrency: "unbounded" })
      yield* settled
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "failed")
      assert.strictEqual((yield* (yield* SessionLive.Service).size).statuses, entryStatuses)
      yield* until(sessions.inMemory, atMostEntryTracked)
      yield* sessions.send(id, "next")
      yield* until(herdr.callsTo("open"), (calls) => calls.some((c) => c.argv.at(-1)?.includes("next") === true))
      yield* sessions.check(id)
      const open = (yield* sessionStore.getSession(id))!
      assert.strictEqual(executionStateOf(open), "open")
      assert.isNull(exitedAt(open))
      yield* writeEnd(id, "pi", { reply: "done again" })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
      assert.include(yield* replyOf(id), "done again")
      yield* TestClock.adjust("10 seconds")
      assert.strictEqual((yield* sessions.inMemory).tracked, 2)
      assert.deepInclude(yield* sessionStore.getSession(id), { status: "idle" })
      yield* sessions.status(id)
      assert.strictEqual((yield* (yield* SessionLive.Service).size).gits, 1)
      yield* sessions.archive(id)
      assert.deepInclude(yield* (yield* SessionLive.Service).size, { statuses: entryStatuses, gits: 0 })
      yield* untilVirtual(sessions.inMemory, atMostEntryTracked)
    }),
    { hooked: ["pi"] },
  )

  test(
    "a check woken for a process that is not the session's current one leaves the session alone",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository)
      const current = (yield* sessionStore.getSession(id))!.process!.id
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      yield* sessions.check(id, current - 1)
      assert.isNull(exitedAt((yield* sessionStore.getSession(id))!))
      yield* sessions.check(id, current)
      assert.isNotNull(exitedAt((yield* sessionStore.getSession(id))!))
    }),
  )

  test(
    "a check that read the session before it started a new process does not end the new one",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository)
      const stateHeld = yield* herdr.hold("state", id)
      yield* harnessExited(id)
      const checking = yield* Effect.forkChild(sessions.check(id))
      yield* stateHeld.reached
      const processHeld = yield* herdr.hold("process", id)
      yield* stateHeld.release()
      yield* processHeld.reached
      const old = (yield* sessionStore.getSession(id))!
      yield* nextProcess(id)
      yield* processHeld.release()
      yield* Fiber.join(checking)
      const now = (yield* sessionStore.getSession(id))!.process!
      assert.notStrictEqual(now.id, old.process!.id)
      assert.isNull(now.endedAt)
    }),
  )

  test(
    "a root session whose harness the runtime no longer shows is ended by its check, which fails the messages waiting on it; a message sent after the exit starts it again; while it moves, a check leaves it",
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const inboxStore = yield* InboxStore.Service
      const repo = yield* makeRepository
      const entryId = yield* rootOfProject(repo)
      const address = { id: "test/coord" }
      const waiting = (yield* inboxStore.sendOnce(entryId, "waiting"))!.row!
      assert.isTrue(yield* sessionStore.detachSession(entryId, RUNTIME, address))
      const first = (yield* sessionStore.currentProcessId(entryId))!
      const ended = () => Effect.map(sessionStore.getSession(entryId), (row) => row!.process!.endedAt)
      yield* sessions.check(entryId)
      assert.isNull(yield* ended())
      yield* sessionStore.reattachSession(entryId)
      yield* sessions.check(entryId)
      assert.isNotNull(yield* ended())
      assert.strictEqual(yield* sessionStore.currentProcessId(entryId), first)
      assert.deepStrictEqual(
        (yield* inboxWithStatus(entryId, "failed")).map((row) => row.id),
        [waiting.id],
      )
      const after = (yield* inboxStore.sendOnce(entryId, "after the exit"))!.row!
      yield* until(inboxWithStatus(entryId, "delivered"), (rows) => rows.some((row) => row.id === after.id))
      const restarted = (yield* sessionStore.getSession(entryId))!.process!
      assert.notStrictEqual(restarted.id, first)
      assert.isNotNull(restarted.placedAt)
      assert.isNull(restarted.endedAt)
    }),
    { hooked: ["pulling-pi"] },
  )

  test(
    "a ready report never sets the status: a restarted session whose terminal reports none stays unknown, and a state the runtime reported stays",
    Effect.gen(function* () {
      const { id, sessionStore } = yield* idleSession(yield* makeRepository)
      const integration = yield* Integration.Service
      yield* nextProcess(id)
      assert.strictEqual((yield* sessionStore.getSession(id))!.status, "unknown")
      yield* integration.ready(id, 4343)
      assert.strictEqual((yield* sessionStore.getSession(id))!.status, "unknown")

      yield* nextProcess(id)
      yield* sessionStore.setStatus(id, "blocked")
      yield* integration.ready(id, 4344)
      assert.strictEqual((yield* sessionStore.getSession(id))!.status, "blocked")
    }),
  )

  test(
    "the ready answer names the execution a launch opened, to that launch's process, until it is accepted; a typed execution or a later one of the same process is never named",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      yield* Ref.set(herdr.onStarted, () => Effect.void)
      yield* herdr.seedAgent("test/coord")
      const { sessionId: id } = yield* sessions.run(yield* runInput(yield* makeRepository))
      yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
      const launch = (yield* sessionStore.openExecution(id))!
      const process = (yield* sessionStore.currentProcessId(id))!
      const ready = (reporter: number, pid = 4242) => integration.ready(id, pid, undefined, reporter)

      assert.deepStrictEqual(yield* ready(process + 1), {}, "a process that is not this launch's")
      assert.deepStrictEqual(yield* ready(process), { processId: process, executionId: launch })
      assert.deepStrictEqual(
        yield* ready(process),
        { processId: process, executionId: launch },
        "asked again before it runs",
      )
      yield* integration.prompt(
        { id, harness: "pi", process },
        JSON.stringify({ type: "accepted", executionId: launch }),
      )
      assert.deepStrictEqual(yield* ready(process), { processId: process }, "a reload or a second process once it runs")

      yield* sessionStore.closeExecution(id, launch, "completed")
      const typed = (yield* (yield* Delivery.Service).userPrompt(id, "typed in the pane", undefined, process))!
      assert.notStrictEqual(typed, launch)
      assert.deepStrictEqual(yield* ready(process), { processId: process }, "an execution a person typed")
      yield* sessionStore.closeExecution(id, typed, "completed")

      const relaunched = yield* nextProcess(id)
      const queued = (yield* sessionStore.startExecution(id, 1)).execution
      assert.deepStrictEqual(yield* ready(relaunched, 4343), { processId: relaunched, executionId: queued })
      assert.deepStrictEqual(
        yield* ready(process, 4344),
        { processId: relaunched, executionId: queued },
        "restarted in place in the same terminal, still carrying the old process id",
      )
      yield* sessionStore.closeExecution(id, queued, "completed")
      yield* sessionStore.startExecution(id, 2)
      assert.deepStrictEqual(
        yield* ready(relaunched, 4343),
        { processId: relaunched },
        "the next execution of a process that had one",
      )
    }),
  )

  test(
    "a root session's exit, recorded while a newer process of it started, leaves the messages queued for the newer process",
    Effect.gen(function* () {
      const runtime = yield* FakeRuntime
      const { id, sessions, sessionStore, inboxStore, entryId, row } = yield* runWorking(yield* makeRepository)
      const target = { id: "test/coord" }
      yield* runtime.updateAgent("test/coord", (agent) => ({ ...agent, alive: false }))
      const held = yield* runtime.hold("present", id)
      const checking = yield* Effect.forkChild(sessions.check(entryId))
      yield* held.reached
      assert.isNotNull((yield* sessionStore.getSession(entryId))!.process!.endedAt)

      const next = yield* sessionStore.startRoot(
        row.projectId,
        "pi",
        { runtime: RUNTIME, target },
        {
          agent: "coordinator",
          targetSessionId: entryId,
        },
      )

      yield* runtime.seedAgent("test/coord")
      const message = (yield* inboxStore.sendOnce(entryId, "for the new process"))!.row!
      yield* held.release()
      yield* Fiber.join(checking)
      const now = (yield* sessionStore.getSession(entryId))!
      assert.strictEqual(now.process!.id, next.process)
      assert.isNull(now.process!.endedAt)
      assert.notInclude(
        (yield* inboxWithStatus(entryId, "dropped")).map((m) => m.id),
        message.id,
      )
    }),
  )

  test(
    "a delivery waiting on the exit does not resume once that exit has failed the queued send",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore, inboxStore } = yield* runWorking(yield* makeRepository)
      const opens = () => Effect.map(herdr.callsTo("open"), (calls) => calls.length)
      const before = yield* opens()
      const stateHeld = yield* herdr.hold("state", id)
      yield* harnessExited(id)
      const checking = yield* Effect.forkChild(sessions.check(id))
      yield* stateHeld.reached
      const processHeld = yield* herdr.hold("process", id)
      yield* stateHeld.release()
      yield* processHeld.reached
      yield* sessions.send(id, "queued")

      for (let i = 0; i < 30; i++) yield* Effect.yieldNow
      assert.lengthOf(yield* inboxStore.pendingInbox(id), 1)
      yield* processHeld.release()
      yield* Fiber.join(checking)

      for (let i = 0; i < 30; i++) yield* Effect.yieldNow
      yield* settled
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "failed")
      assert.isNotNull(exitedAt((yield* sessionStore.getSession(id))!))
      assert.lengthOf(yield* inboxStore.pendingInbox(id), 0)
      assert.lengthOf(yield* inboxWithStatus(id, "failed"), 1)
      assert.strictEqual(yield* opens(), before)
      const notices = yield* sqlNotices(id)
      assert.lengthOf(notices, 1)
      assert.include(notices[0], "exited during an execution")
      assert.include(notices[0], "Not delivered:\n\nqueued")
    }),
  )

  test(
    "a grok that exits during the execution it took up from its launch prompt fails it, not as not started",
    Effect.gen(function* () {
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, "grok")
      yield* harnessExited(id)
      yield* sessions.check(id)
      yield* settled
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "failed")
      const notices = yield* sqlNotices(id)
      assert.lengthOf(notices, 1)
      assert.include(notices[0], "exited during an execution")
    }),
    { hooked: ["grok"] },
  )

  test(
    "run without a harness and nothing to inherit is NoHarnessChosen",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const { parentSessionId: _, ...input } = yield* runInput(repo)

      const error = yield* Effect.flip(
        (yield* Session.Service).run({
          ...input,
          harness: undefined,
          origin: {
            environmentId: Environment.Id.make("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
            projectId: "p",
            sessionId: SessionId.make("ses_aaaaaaaaaaaa0000000000000A"),
          },
        }),
      )

      assert.strictEqual(error._tag, "NoHarnessChosen")
      assert.include(error.message, "no harness to inherit")
      assert.include(error.message, "this environment can run: ")
    }),
    { missingBinary: ["claude"] },
  )

  test(
    "an inherited harness that cannot run here fails naming whose it was, and lists the harnesses this machine can run",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const parent = yield* rootOfProject(repo)

      const error = yield* Effect.flip((yield* Session.Service).run({ ...(yield* runInput(repo)), harness: undefined }))

      assert.strictEqual(error._tag, "HarnessUnavailable")
      assert.include(error.message, `(inherited from ${parent})`)
      assert.match(error.message, /this environment can run: .*claude/)
      assert.notMatch(error.message, /can run: .*\bpi\b/)
    }),
    { missingBinary: ["pi"] },
  )

  test(
    "a harness whose model listing failed is refused before launch with the reason",
    Effect.gen(function* () {
      const repo = yield* makeRepository

      const error = yield* Effect.flip((yield* Session.Service).run({ ...(yield* runInput(repo)), harness: "pi" }))

      assert.strictEqual(error._tag, "HarnessUnavailable")
      assert.include(error.message, "pi model discovery failed: Not logged in")
    }),
    { unusable: ["pi"] },
  )

  test(
    "a git read that fails marks that session unknown and still lists the others",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const broken = yield* runWorking(repo)
      const fine = yield* runWorking(repo)
      yield* (yield* FakeGit).checkout(yield* sessionWorktree(broken.id), { stateError: "worktree unreadable" })
      const listed = yield* broken.sessions.statuses({ stopped: true })
      const failed = listed[broken.id]
      const other = listed[fine.id]
      assert.deepStrictEqual(failed?.git, { type: "unknown", error: "Git.state: worktree unreadable" })
      assert.strictEqual(other?.git?.type === "known" && other.git.saved, true)
    }),
  )
})
