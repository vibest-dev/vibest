import { assert, describe } from "@effect/vitest"
import { executionStateOf } from "@vibest/core/database/rows"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/testkit/fake-runtime"
import { HARNESSES, RUNTIME_ENDED } from "@vibest/testkit/harnesses"
import { settled, untilVirtual } from "@vibest/testkit/observe"
import { makeRepository } from "@vibest/testkit/session"
import { runInput, runWorking, test } from "@vibest/testkit/sessions-helpers"
import { Effect } from "effect"

const declared = { harnesses: [...HARNESSES, RUNTIME_ENDED] }

const working = (id: string) =>
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    yield* herdr.updateAgent((yield* herdr.agent(id))!.terminal, (agent) => ({ ...agent, status: "working" }))
  })

describe("a harness without an execution end report", () => {
  test(
    "its execution completes with no reply when the runtime shows it idle after working",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, RUNTIME_ENDED.id)
      yield* working(id)
      yield* sessions.check(id)
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
    }),
    declared,
  )

  test(
    "an idle runtime before any working does not end it; it ends not_started after the confirmation timeout",
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* (yield* FakeRuntime).seedAgent("test/coord")
      const ran = yield* sessions.run(yield* runInput(repo, RUNTIME_ENDED.id))
      const id = ran.id
      assert.deepStrictEqual(ran.notes, [
        {
          message: `the tool guard and reply collection are not available for declared; read its answer with vibest peek ${id}`,
        },
      ])
      yield* untilVirtual(
        sessionStore.getSession(id),
        (w) => (w ? executionStateOf(w) : undefined) === "not_started",
        "1 second",
      )
    }),
    { ...declared, promptsIgnored: true },
  )

  test(
    "vibest interrupt ends it interrupted",
    Effect.gen(function* () {
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, RUNTIME_ENDED.id)
      yield* working(id)
      yield* sessions.check(id)
      const answer = yield* sessions.interrupt(id)
      assert.include(answer.message, "interrupted")
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "interrupted")
    }),
    declared,
  )
})
