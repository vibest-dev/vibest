import { assert, describe } from "@effect/vitest"
import { executionStateOf } from "@vibest/core/database/rows"
import { Session } from "@vibest/core/session"
import { SessionLocks } from "@vibest/core/session/locks"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/testkit/fake-runtime"
import { HARNESSES, RUNTIME_ENDED } from "@vibest/testkit/harnesses"
import { settled, untilVirtual } from "@vibest/testkit/observe"
import { makeRepository } from "@vibest/testkit/session"
import { runInput, runWorking, test } from "@vibest/testkit/sessions-helpers"
import { Deferred, Effect, Fiber, Ref } from "effect"

const declared = { harnesses: [...HARNESSES, RUNTIME_ENDED] }

describe("a harness without an execution end report", () => {
  test(
    "its execution completes with no reply when the runtime shows it idle after working",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, RUNTIME_ENDED.id)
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
          message: `the tool guard and reply collection are not available for runtime-ended; read its answer with vibest peek ${id}`,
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
    "a working then idle report while the session lock is held completes the second execution",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const locks = yield* SessionLocks.Service
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, RUNTIME_ENDED.id)
      const state = Effect.map(sessionStore.getSession(id), (row) => executionStateOf(row!))
      yield* herdr.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      assert.strictEqual(yield* state, "completed")
      yield* Ref.set(herdr.skipPromptUpdates, 1)
      yield* sessions.send(id, "next")
      yield* settled
      const held = yield* Deferred.make<void>()
      const release = yield* Deferred.make<void>()

      const holder = yield* Effect.forkChild(
        locks.withLock(id)(Deferred.succeed(held, undefined).pipe(Effect.andThen(Deferred.await(release)))),
      )

      yield* Deferred.await(held)
      const terminal = (yield* herdr.agent(id))!.terminal
      yield* herdr.updateAgent(terminal, (agent) => ({ ...agent, status: "working" }))
      yield* Effect.yieldNow
      yield* herdr.updateAgent(terminal, (agent) => ({ ...agent, status: "idle" }))
      yield* Effect.yieldNow
      yield* Deferred.succeed(release, undefined)
      yield* Fiber.join(holder)
      yield* settled
      yield* untilVirtual(state, (s) => s !== "open", "1 second")
      assert.strictEqual(yield* state, "completed")
    }),
    { ...declared, statusEvents: true },
  )

  test(
    "vibest interrupt ends it interrupted",
    Effect.gen(function* () {
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository, RUNTIME_ENDED.id)
      yield* sessions.check(id)
      const answer = yield* sessions.interrupt(id)
      assert.include(answer.message, "interrupted")
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "interrupted")
    }),
    declared,
  )
})
