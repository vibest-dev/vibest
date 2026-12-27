import { assert, describe } from "@effect/vitest"
import { runInput, runWorking, test } from "@vibest/cli/fakes/sessions-helpers"
import { exitedAt, terminalOf } from "@vibest/core/database/rows"
import { Admission } from "@vibest/core/dispatch/admission"
import { PULLING_PI } from "@vibest/core/fakes/harnesses"
import { processEnds, settled, until, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import type { SessionId } from "@vibest/schema/id"
import { Deferred, Effect } from "effect"
import { SqlClient } from "effect/sql"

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
      (row) => row?.process?.id === process && (row.process.readyAt ?? null) !== null && exitedAt(row) === null,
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

  test(
    "an idle agent waits for room under the limit on running agents",
    Effect.gen(function* () {
      const { child, sessions, sessionStore } = yield* threeAgents
      yield* (yield* Admission.Service).configure([{ max: 1 }])
      yield* sessions.restart([child], undefined)
      yield* until(processEnds(child), (ends) => ends.length === 1)
      yield* settled
      assert.strictEqual((yield* sessionStore.getSession(child))!.process!.id, 1)
      yield* (yield* Admission.Service).configure([{ max: 10 }])
      yield* running(child, 2)
    }),
    { harnesses: [PULLING_PI] },
  )
})
