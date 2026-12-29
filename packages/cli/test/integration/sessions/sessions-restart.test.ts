import { assert, describe } from "@effect/vitest"
import { PluginHost } from "@vibest/cli/fakes/session"
import { runInput, runWorking, test } from "@vibest/cli/fakes/sessions-helpers"
import { terminalOf } from "@vibest/core/database/rows"
import { Admission } from "@vibest/core/dispatch/admission"
import { projectOf } from "@vibest/core/fakes/directory"
import { PULLING_PI } from "@vibest/core/fakes/harnesses"
import { processEnds, settled, until, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { SessionLaunch } from "@vibest/core/session/entry"
import { SessionStore } from "@vibest/core/session/store"
import { idleStop } from "@vibest/plugin-builtins"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import type { SessionId } from "@vibest/schema/id"
import { Clock, Effect } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const counts = (id: SessionId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const [row] = yield* sql<{ inbox: number; executions: number }>`SELECT
      (SELECT count(*) FROM inbox WHERE recipient_session_id = ${id}) AS inbox,
      (SELECT count(*) FROM execution WHERE session_id = ${id}) AS executions`.pipe(Effect.orDie)

    return row!
  })

const running = (id: SessionId, process: number) =>
  Effect.flatMap(SessionStore.Service, (store) =>
    until(
      store.getSession(id),
      (row) => row?.process?.id === process && (row.process.readyAt ?? null) !== null && terminalOf(row) !== null,
    ),
  )

const threeAgents = Effect.gen(function* () {
  const repo = yield* makeRepository
  const { id: idle, sessions, sessionStore } = yield* runWorking(repo, PULLING_PI.id)
  const input = yield* runInput(repo, PULLING_PI.id)

  const finish = (id: SessionId) =>
    Effect.gen(function* () {
      yield* sessionStore.noteConversation(id, `conversation-${id}`)
      yield* writeEnd(id, PULLING_PI.id, { reply: "done", executionId: (yield* sessionStore.openExecution(id))! })
    })

  const start = (parentSessionId: SessionId) =>
    Effect.gen(function* () {
      const { sessionId } = yield* sessions.run({ ...input, parentSessionId })
      yield* until(sessionStore.executionTaken(sessionId), Boolean)

      return sessionId
    })

  yield* finish(idle)
  const working = yield* start(idle)
  yield* sessionStore.noteConversation(working, `conversation-${working}`)
  const child = yield* start(idle)
  yield* finish(child)
  yield* settled

  return { idle, working, child, sessions, sessionStore }
})

describe.concurrent("Session.restart", () => {
  test(
    "opens a working and an idle agent again, says nothing to the idle one, puts a child back beside its creator, and leaves a stopped one stopped",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { idle, working, child, sessions, sessionStore } = yield* threeAgents

      const { sessionId: stopped } = yield* sessions
        .run({
          ...(yield* runInput((yield* sessionStore.sessionDirectory(idle))!, PULLING_PI.id)),
          parentSessionId: idle,
        })
        .pipe(Effect.orDie)

      yield* until(sessionStore.executionTaken(stopped), Boolean)
      yield* sessionStore.noteConversation(stopped, "conversation-stopped")
      yield* writeEnd(stopped, PULLING_PI.id, {
        reply: "done",
        executionId: (yield* sessionStore.openExecution(stopped))!,
      })
      yield* settled
      yield* sessions.stop(stopped, { type: "user" })

      const before = {
        idle: yield* counts(idle),
        child: yield* counts(child),
        stopped: yield* counts(stopped),
        working: yield* counts(working),
      }

      const opened = (yield* herdr.callsTo("open")).length
      yield* sessions.restart([idle, working, child, stopped], undefined)
      const row = yield* running(idle, 2)
      yield* running(working, 2)
      yield* running(child, 2)
      yield* settled

      assert.strictEqual(row!.process!.harnessSessionId, `conversation-${idle}`)
      assert.deepStrictEqual(yield* counts(idle), before.idle)
      assert.deepStrictEqual(yield* counts(child), before.child)
      assert.deepStrictEqual(yield* counts(stopped), before.stopped)
      assert.deepStrictEqual(yield* counts(working), {
        inbox: before.working.inbox + 1,
        executions: before.working.executions + 1,
      })
      assert.isUndefined(yield* sessionStore.openExecution(idle))
      assert.deepStrictEqual(yield* processEnds(stopped), ["stopped"])

      const calls = (yield* herdr.callsTo("open")).slice(opened)
      const place = terminalOf(row!)!.target["id"]
      assert.lengthOf(calls, 3)
      assert.deepStrictEqual(
        calls.map((call) => call.parent === place),
        [false, true, true],
      )
    }),
    { harnesses: [PULLING_PI] },
  )

  for (const older of ["idle", "working"] as const)
    test(
      `under a limit of 1 the interrupted work goes on and the idle agent stays closed until its next message, with the ${older} one older`,
      Effect.gen(function* () {
        const repo = yield* makeRepository
        const { id: first, sessions, sessionStore, entryId } = yield* runWorking(repo, PULLING_PI.id)
        const { sessionId: second } = yield* sessions.run(yield* runInput(repo, PULLING_PI.id))
        yield* until(sessionStore.executionTaken(second), Boolean)
        const [idle, working] = older === "idle" ? [first, second] : [second, first]
        yield* sessionStore.noteConversation(idle, "conversation-idle")
        yield* sessionStore.noteConversation(working, "conversation-working")
        yield* writeEnd(idle, PULLING_PI.id, {
          reply: "done",
          executionId: (yield* sessionStore.openExecution(idle))!,
        })
        yield* settled
        yield* sessionStore.endProcess(entryId, "exited")
        yield* (yield* Admission.Service).configure([{ max: 1 }])

        yield* sessions.restart([first, second], undefined)
        yield* running(working, 2)
        yield* until(processEnds(idle), (ends) => ends.length === 1)
        yield* settled

        assert.isDefined(yield* sessionStore.openExecution(working))
        assert.deepStrictEqual(yield* processEnds(idle), ["restart"])
        assert.strictEqual((yield* sessions.get(idle)).state, "open")

        yield* (yield* Admission.Service).configure([{ max: 2 }])
        yield* settled
        assert.strictEqual((yield* sessionStore.getSession(idle))!.process!.id, 1)
        yield* sessions.send(idle, "go on")
        yield* running(idle, 2)
      }),
      { harnesses: [PULLING_PI] },
    )

  test(
    "a restart of the server leaves the shown age of an idle agent alone",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const { id: idle, sessions, sessionStore } = yield* runWorking(repo, PULLING_PI.id)
      yield* sessionStore.noteConversation(idle, "conversation-idle")
      yield* writeEnd(idle, PULLING_PI.id, {
        reply: "done",
        executionId: (yield* sessionStore.openExecution(idle))!,
      })
      yield* settled

      const before = (yield* sessions.get(idle)).activeAt
      yield* TestClock.adjust("10 minutes")
      assert.isAbove(yield* Clock.currentTimeMillis, before)

      yield* sessions.restart([idle], undefined)
      yield* running(idle, 2)
      yield* settled

      const after = yield* sessions.get(idle)
      assert.strictEqual(after.state, "open")
      assert.strictEqual(after.activeAt, before)
    }),
    { harnesses: [PULLING_PI] },
  )

  test(
    "reopening a stopped agent by hand after a long rest is not stopped at the next idle-stop sweep",
    Effect.gen(function* () {
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      const { id: child, sessions, sessionStore } = yield* runWorking(repo, PULLING_PI.id)
      yield* sessionStore.noteConversation(child, "conversation-child")
      yield* writeEnd(child, PULLING_PI.id, {
        reply: "done",
        executionId: (yield* sessionStore.openExecution(child))!,
      })
      yield* settled
      yield* sessions.stop(child, { type: "user" })
      yield* settled

      const stopped = yield* sessions.get(child)
      assert.strictEqual(stopped.state, "stopped")

      yield* TestClock.adjust("25 hours")
      const reopenedAt = yield* Clock.currentTimeMillis
      assert.isAbove(reopenedAt, stopped.activeAt)

      yield* (yield* SessionLaunch.Service).launch({
        projectId,
        root: repo,
        sessionId: child,
        harnessSession: "continue",
        harness: undefined,
        provider: undefined,
        model: undefined,
        focus: false,
        runtime: "herdr",
        agent: undefined,
      })
      yield* settled

      const reopened = yield* sessions.get(child)
      assert.strictEqual(reopened.state, "open")
      assert.strictEqual(reopened.activeAt, reopenedAt)

      yield* (yield* PluginHost).load([{ plugin: idleStop, options: { idleMinutes: 30, archiveHours: 24 } }])
      yield* settled
      yield* TestClock.adjust("5 minutes")
      yield* settled

      const afterSweep = yield* sessions.get(child)
      assert.strictEqual(afterSweep.state, "open")
      assert.strictEqual(afterSweep.activeAt, reopenedAt)

      yield* TestClock.adjust("26 minutes")
      yield* untilVirtual(sessions.get(child), (info) => info.state === "stopped", "1 minute")
    }),
    { harnesses: [PULLING_PI] },
  )
})
