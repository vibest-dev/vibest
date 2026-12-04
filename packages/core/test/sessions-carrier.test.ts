import { assert } from "@effect/vitest"
import { Session } from "@vibest/core/session"
import { FakeRuntime } from "@vibest/testkit/fake-runtime"
import { makeRepository } from "@vibest/testkit/session"
import { idleSession, test } from "@vibest/testkit/sessions-helpers"
import { Effect, Exit, Fiber } from "effect"
import { SqlClient } from "effect/sql"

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
      WHERE aggregate_id = ${id} AND type = 'process.ended.1'`,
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
