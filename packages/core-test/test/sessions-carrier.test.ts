import { assert } from "@effect/vitest"
import { terminalOf } from "@vibest/core/database/rows"
import { Session } from "@vibest/core/session"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { makeRepository, restartSessions, restartWithRuntimePlugin } from "@vibest/testkit/session"
import { idleSession, readyCandidates, test } from "@vibest/testkit/sessions-helpers"
import { Deferred, Effect, Exit, Fiber } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

import { until } from "../../core/fakes/observe.ts"

const carrier = (id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql<{ harness: string; process: number }>`SELECT harness, process_id AS process FROM session WHERE id = ${id}`,
  )

const processes = (id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql<{
        id: number
        harness: string
        endReason: string | null
      }>`SELECT id, harness, end_reason FROM process WHERE session_id = ${id} ORDER BY id`,
  )

const endedFailure = (id: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql<{ failure: string | null }>`SELECT json_extract(data, '$.failure') AS failure FROM event
      WHERE aggregate_id = ${id} AND type = 'process.ended.2'`,
  )

test(
  "a handoff whose new harness does not start changes nothing and ends only the candidate",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const { sessions, id } = yield* idleSession(yield* makeRepository)
    const before = yield* carrier(id)
    const held = yield* runtime.hold("open")
    const handing = yield* Effect.forkChild(sessions.handoff(id, { harness: "claude" }, { type: "user" }))
    yield* held.reached
    yield* held.release("failed")
    const exit = yield* Fiber.await(handing)

    assert.isTrue(Exit.isFailure(exit))
    assert.deepStrictEqual(yield* carrier(id), before)
    const [current, candidate] = yield* processes(id)
    assert.deepStrictEqual([current?.harness, current?.endReason], ["pi", null])
    assert.deepStrictEqual([candidate?.harness, candidate?.endReason], ["claude", "launch_failed"])
    assert.deepStrictEqual(yield* endedFailure(id), [{ failure: "claude did not start: open: failed" }])
    assert.isTrue(
      Exit.isFailure(yield* Effect.exit((yield* Session.Service).handoff(id, { harness: "pi" }, { type: "user" }))),
    )
  }),
  { hooked: ["pi", "claude"] },
)

test(
  "a handoff whose old terminal does not close switches, keeps the old process live and says so",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const { sessions, sessionStore, id } = yield* idleSession(yield* makeRepository)
    yield* readyCandidates
    const old = terminalOf((yield* sessionStore.getSession(id))!)!
    const held = yield* runtime.hold("close", old.target.id)
    const handing = yield* Effect.forkChild(sessions.handoff(id, { harness: "claude" }, { type: "user" }))
    yield* held.reached
    yield* held.release("unreachable")
    const done = yield* Fiber.join(handing)

    assert.include(done.message, "now runs on claude")
    assert.include(done.message, "the old carrier could not be closed")
    const [current, candidate] = yield* processes(id)
    assert.deepStrictEqual([current?.harness, current?.endReason], ["pi", null])
    assert.deepStrictEqual([candidate?.harness, candidate?.endReason], ["claude", null])
    assert.deepStrictEqual(yield* carrier(id), [{ harness: "claude", process: candidate!.id }])

    const again = yield* runtime.hold("close", old.target.id)
    const restarting = yield* Effect.forkChild(restartSessions)
    yield* again.reached
    yield* again.release("unreachable")
    const next = yield* Fiber.join(restarting)
    yield* until(next.inMemory, (m) => m.reconciles > 0)
    const [kept] = yield* processes(id)
    assert.deepStrictEqual([kept?.harness, kept?.endReason], ["pi", null])
  }),
  { hooked: ["pi", "claude"] },
)

test(
  "after a restart whose runtime plugin activates late, the startup pass still ends the old carrier a handoff left live",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const { sessions, sessionStore, id } = yield* idleSession(yield* makeRepository)
    yield* readyCandidates
    const old = terminalOf((yield* sessionStore.getSession(id))!)!
    const held = yield* runtime.hold("close", old.target.id)
    const handing = yield* Effect.forkChild(sessions.handoff(id, { harness: "claude" }, { type: "user" }))
    yield* held.reached
    yield* held.release("unreachable")
    yield* Fiber.join(handing)

    const activated = yield* Deferred.make<void>()
    yield* restartWithRuntimePlugin(Deferred.await(activated))
    yield* TestClock.withLive(Effect.sleep("300 millis"))
    assert.deepStrictEqual(
      (yield* processes(id)).map((p) => p.endReason),
      [null, null],
    )
    yield* Deferred.succeed(activated, undefined)
    yield* until(processes(id), ([kept]) => kept?.endReason !== null)
    assert.deepStrictEqual(
      (yield* processes(id)).map((p) => p.endReason),
      ["handoff", null],
    )
  }),
  { hooked: ["pi", "claude"] },
)
