import { assert, describe } from "@effect/vitest"
import {
  runInput,
  runWorking,
  idleSession,
  inboxWithStatus,
  sessionWorktree,
  test,
  executionAndSentCounts,
  sqlNotices,
} from "@vibest/cli/fakes/sessions-helpers"
import { AttentionStore } from "@vibest/core/attention/store"
import { archived, exitedAt, executionStateOf } from "@vibest/core/database/rows"
import { rootPending } from "@vibest/core/fakes/directory"
import { FakeGit } from "@vibest/core/fakes/fake-git"
import { CLAUDE, PI } from "@vibest/core/fakes/harnesses"
import { joinVirtual, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Layout } from "@vibest/schema/layout"
import type { AgentStatus } from "@vibest/schema/session"
import { Clock, Effect, Fiber, FileSystem } from "effect"
import { TestClock } from "effect/testing"

const terminalOfA = (harness: "pi" | "claude") =>
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const working = yield* runWorking(yield* makeRepository, harness)
    const { id, sessions, sessionStore } = working
    yield* writeEnd(id, harness, { type: "execution.end", reply: "done" })
    yield* sessionStore.startObserved(id, "go on", (yield* Clock.currentTimeMillis) + 2000)

    const reads = Effect.all([
      Effect.map(sessions.lastStatus(id), (told) => told?.status),
      Effect.map(sessions.get(id), ({ needs }) => needs),
    ])

    const says = (status: AgentStatus) =>
      herdr.updateAgent(id, (agent) => ({ ...agent, status })).pipe(Effect.andThen(sessions.check(id)))

    return { ...working, reads, says }
  })

describe.concurrent("Session", () => {
  test(
    "an execution end that lands after the terminal died, with a send queued: the exit is recorded and fails the send; nothing resumes the session",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository)
      yield* sessions.send(id, "queued")
      const placed = (yield* herdr.callsTo("open")).length
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      yield* writeEnd(id, "pi", { reply: "", interrupted: true })
      yield* untilVirtual(sessionStore.getSession(id), (row) => (row ? exitedAt(row) : undefined) != null)
      assert.deepStrictEqual(
        (yield* inboxWithStatus(id, "failed")).map((r) => r.text),
        ["queued"],
      )
      assert.lengthOf(yield* herdr.callsTo("open"), placed)
    }),
    { hooked: ["pi"] },
  )

  test(
    "a stop on the condition of idleness leaves a session that did work since then running, also once that work has finished",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessionStore = yield* SessionStore.Service
      const { id, sessions } = yield* idleSession(yield* makeRepository)
      const seen = (yield* sessionStore.getSession(id))!.lastActiveAt
      yield* TestClock.adjust("1 second")
      yield* sessions.send(id, "more work")
      const execution = yield* untilVirtual(sessionStore.openExecution(id), (open) => open !== undefined)
      yield* herdr.endExecution(id)
      yield* writeEnd(id, "pi", { reply: "done", executionId: execution! })
      yield* sessions.check(id)
      yield* untilVirtual(
        sessionStore.getSession(id),
        (row) => row !== undefined && executionStateOf(row) === "completed",
      )
      const out = yield* sessions.stop(id, { type: "plugin", plugin: "test" }, seen)
      assert.isFalse(out.stopped)
      assert.deepStrictEqual(yield* herdr.callsTo("close"), [])
      assert.isNull(exitedAt((yield* sessionStore.getSession(id))!))
      assert.isTrue((yield* sessions.stop(id, { type: "user" })).stopped)
    }),
  )

  const installed = { pi: "2.0.0" }

  test(
    "a message to a stopped session on a harness that is too old opens no terminal and says how to update it",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions } = yield* idleSession(yield* makeRepository)
      yield* sessions.stop(id, { type: "user" })
      const opened = yield* herdr.callsTo("open")

      installed.pi = "1.0.0"
      yield* sessions.send(id, "more work")

      const notices = yield* untilVirtual(sqlNotices(id), (all) => all.some((text) => text.includes("failed to start")))
      assert.include(
        notices.at(-1),
        "failed to start pi: pi 1.0.0 is too old (requires >= 2.0.0). Run vibest harness upgrade pi",
      )
      assert.deepStrictEqual(yield* herdr.callsTo("open"), opened)
    }),
    { versions: installed, harnesses: [{ ...PI, version: { min: "2.0.0" } }, CLAUDE] },
  )

  test(
    "an agent's run on a harness that is too old opens no terminal and says how to update it",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const input = yield* runInput(yield* makeRepository)
      const opened = yield* herdr.callsTo("open")

      const error = yield* Effect.flip((yield* Session.Service).run({ ...input, harness: "pi" }))

      assert.strictEqual(error._tag, "HarnessUnavailable")
      assert.include(error.message, "pi 1.0.0 is too old (requires >= 2.0.0). Run vibest harness upgrade pi")
      assert.deepStrictEqual(yield* herdr.callsTo("open"), opened)
    }),
    { versions: { pi: "1.0.0" }, harnesses: [{ ...PI, version: { min: "2.0.0" } }, CLAUDE] },
  )

  test(
    "a Send accepted just before vibest archive does not bring the removed session back; its message fails once",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions } = yield* runWorking(yield* makeRepository, "claude")
      const opens = Effect.map(herdr.callsTo("open"), (calls) => calls.length)
      const before = yield* opens
      const held = yield* herdr.hold("send", id)
      const removing = yield* Effect.forkChild(sessions.archive(id, { keepWorktree: true }))
      yield* held.reached
      yield* sessions.send(id, "late")
      yield* writeEnd(id, "claude", { type: "execution.end", reply: "", interrupted: true })
      yield* held.release()
      assert.deepInclude(yield* Fiber.join(removing), { worktree: "kept" })
      yield* TestClock.withLive(Effect.sleep("100 millis"))
      yield* sessions.check(id)
      assert.strictEqual(yield* opens, before)
      assert.isFalse((yield* herdr.callsTo("send")).some((c) => c.text?.includes("late") === true))
      const notices = yield* sqlNotices(id)
      const late = notices.filter((m) => m.endsWith("\n\nlate"))
      assert.strictEqual(late.length, 1)
      assert.include(late[0], "was not delivered: it was archived")
      assert.deepInclude(yield* sessions.archive(id), { worktree: "removed" })
    }),
  )

  test(
    "remove of a worktree that is gone, or not this repository's, reconciles its processes and leaves the directory alone",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const repo = yield* makeRepository
      const a = yield* idleSession(repo)
      yield* fs.remove(yield* sessionWorktree(a.id), { recursive: true })
      assert.deepInclude((yield* a.sessions.archive(a.id))!, { pane: "closed", workspace: "none", worktree: "gone" })
      assert.isNotNull(exitedAt((yield* a.sessionStore.getSession(a.id))!))

      const b = yield* idleSession(repo)
      const wb = yield* sessionWorktree(b.id)
      const fakeGit = yield* FakeGit
      yield* fakeGit.git.removeWorktree(repo, wb)
      yield* fs.makeDirectory(wb)
      yield* fakeGit.repository(wb)
      yield* fs.writeFileString(`${wb}/mine.txt`, "the user's")
      const out = (yield* b.sessions.archive(b.id))!
      assert.deepInclude(out, { worktree: "kept" })
      assert.match(out.reasons.join("\n"), /not a worktree of its repository/)
      assert.isTrue(yield* fs.exists(`${wb}/mine.txt`))
    }),
  )

  for (const harness of ["claude", "pi"] as const)
    test(
      `remove of a working ${harness} session: the aborted execution end of its interrupt is no result, written during the interrupt or after`,
      Effect.gen(function* () {
        const herdr = yield* FakeRuntime
        const repo = yield* makeRepository
        const aborted = { type: "execution.end", reply: "", interrupted: true }
        const during = yield* runWorking(repo, harness)
        const held = yield* herdr.hold("send", during.id)
        const removing = yield* Effect.forkChild(during.sessions.archive(during.id))
        yield* held.reached
        yield* writeEnd(during.id, harness, aborted, 60_000)
        yield* held.release()
        yield* Fiber.join(removing)
        const after = yield* runWorking(repo, harness)
        yield* joinVirtual(after.sessions.archive(after.id))
        yield* writeEnd(after.id, harness, aborted, 60_000)
        yield* TestClock.adjust("2 minutes")

        for (const [entry, expected] of [
          [during, "interrupted"],
          [after, "lost"],
        ] as const) {
          const { id, sessions, sessionStore, inboxStore } = entry
          const row = (yield* sessionStore.getSession(id))!
          assert.isTrue(archived(row), id)
          yield* sessions.check(id)
          assert.deepStrictEqual(yield* executionAndSentCounts(id), { executions: 1, sent: 0 }, id)
          assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), expected, id)
          const pending = yield* rootPending(sessionStore, inboxStore, row.projectId)
          assert.ok(pending.every((item) => item.text.includes("was not delivered")))
        }
      }),
      harness === "pi" ? { hooked: ["pi"] } : undefined,
    )

  test(
    "vibest interrupt is confirmed by the execution's end hook, not by the terminal leaving working",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, "claude")
      const interrupting = yield* Effect.forkChild(sessions.interrupt(id))
      yield* untilVirtual(herdr.callsTo("send"), (calls) => calls.some((c) => c.keys !== undefined))
      yield* TestClock.adjust("5 seconds")
      assert.isUndefined(interrupting.pollUnsafe())
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")
      yield* writeEnd(id, "claude", { type: "execution.end", reply: "", interrupted: true })
      assert.include(
        (yield* Fiber.join(interrupting)).message,
        "interrupted; its terminal, worktree and session are kept",
      )
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "interrupted")
    }),
  )

  test(
    "a program that says blocked after a failed turn reads error; with an open attention item it reads blocked and needs an answer",
    Effect.gen(function* () {
      const attention = yield* AttentionStore.Service
      const { id, row, sessionStore, reads, says } = yield* terminalOfA("claude")

      yield* says("blocked")
      assert.deepStrictEqual(yield* reads, ["blocked", "answer"])
      yield* writeEnd(id, "claude", { type: "execution.end", failure: "authentication_failed" }, 3000)
      assert.deepStrictEqual(yield* reads, ["error", "look"])

      const asker = { type: "session", environmentId: sessionStore.environmentId, sessionId: id } as const
      yield* attention.open(row.projectId, id, { summary: "sign in again?" }, asker)
      assert.deepStrictEqual(yield* reads, ["blocked", "answer"])
    }),
  )

  test(
    "a program that says idle after a failed turn keeps reading error once the user has looked, and idle after a turn that worked",
    Effect.gen(function* () {
      const { id, sessionStore, reads, says } = yield* terminalOfA("pi")

      yield* says("idle")
      yield* writeEnd(id, "pi", { reply: "", failure: "401 refused" }, 3000)
      assert.deepStrictEqual(yield* reads, ["error", "look"])
      yield* sessionStore.markSeen(id)
      assert.deepStrictEqual(yield* reads, ["error", null])

      yield* sessionStore.startObserved(id, "again", (yield* Clock.currentTimeMillis) + 4000)
      yield* writeEnd(id, "pi", { reply: "done" }, 5000)
      assert.deepStrictEqual(yield* reads, ["idle", "look"])
    }),
    { hooked: ["pi"], harnesses: [{ ...PI, failureStatus: "idle" }, CLAUDE] },
  )

  test(
    "a program that reports its errors itself reads blocked and needs an answer when it opens its own sign-in after a failed turn",
    Effect.gen(function* () {
      const { id, sessionStore, reads, says } = yield* terminalOfA("pi")

      yield* says("error")
      yield* writeEnd(id, "pi", { reply: "", failure: "401 refused" }, 3000)
      yield* sessionStore.markSeen(id)
      assert.deepStrictEqual(yield* reads, ["error", null])
      yield* says("blocked")
      assert.deepStrictEqual(yield* reads, ["blocked", "answer"])
    }),
    { hooked: ["pi"] },
  )

  test(
    "interrupt that no end hook confirms: not confirmed, the execution stays open, so the late aborted turn.complete is delivered as an interrupted result",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, "claude")
      const interrupting = yield* Effect.forkChild(sessions.interrupt(id))
      yield* untilVirtual(
        Effect.sync(() => interrupting.pollUnsafe()),
        (exit) => exit !== undefined,
      )
      assert.include((yield* Fiber.join(interrupting)).message, "did not confirm the interrupt within 10s")
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")
      yield* writeEnd(id, "claude", { type: "execution.end", reply: "", interrupted: true })
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "interrupted")
      assert.deepStrictEqual(yield* sqlNotices(id), [])
    }),
    { interruptIgnored: true },
  )

  test(
    "sessions of the same project share one scratchpad that exists on disk and survives archive",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const repo = yield* makeRepository
      const a = yield* idleSession(repo)
      const b = yield* idleSession(repo)
      const rowA = (yield* a.sessionStore.getSession(a.id))!
      const rowB = (yield* b.sessionStore.getSession(b.id))!
      assert.strictEqual(rowA.projectId, rowB.projectId)

      const scratchA = (yield* Layout).scratchpadDir(rowA.projectId)
      assert.isTrue(scratchA.endsWith(`/${rowA.projectId}/scratchpad`))
      assert.isTrue(yield* fs.exists(scratchA))

      const handoff = `${scratchA}/handoff.md`
      yield* fs.writeFileString(handoff, "shared notes")
      yield* a.sessions.archive(a.id)
      assert.isTrue(yield* fs.exists(handoff))
      assert.strictEqual(yield* fs.readFileString(handoff), "shared notes")
    }),
  )
})
