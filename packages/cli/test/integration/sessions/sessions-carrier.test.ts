import { assert } from "@effect/vitest"
import { restartSessions, restartWithRuntimePlugin, type TestOptions } from "@vibest/cli/fakes/session"
import { idleSession, readyCandidates, test } from "@vibest/cli/fakes/sessions-helpers"
import { terminalOf } from "@vibest/core/database/rows"
import { eventsOf, until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Session } from "@vibest/core/session"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Deferred, Effect, Exit, Fiber } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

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
    const ended = yield* eventsOf(id, "process.ended")
    assert.deepStrictEqual([current?.harness, current?.endReason], ["pi", null])
    assert.deepStrictEqual([candidate?.harness, candidate?.endReason], ["claude", "launch_failed"])
    assert.deepStrictEqual(
      ended.map((event) => event.data.failure),
      ["claude did not start: open: failed"],
    )
    assert.isTrue(
      Exit.isFailure(yield* Effect.exit((yield* Session.Service).handoff(id, { harness: "pi" }, { type: "user" }))),
    )
  }),
  { hooked: ["pi", "claude"] },
)

const lockHeldFor = () => {
  const asked = Deferred.makeUnsafe<void>()
  const held = { session: "" }

  const sessionLocks: NonNullable<TestOptions["sessionLocks"]> = (locks) => ({
    ...locks,
    withLock: (key) => (effect) =>
      Effect.suspend(() =>
        key === held.session
          ? Deferred.succeed(asked, undefined).pipe(Effect.andThen(Effect.never))
          : locks.withLock(key)(effect),
      ),
  })

  return {
    sessionLocks,
    hold: (session: string) => Effect.sync(() => (held.session = session)),
    asked: Deferred.await(asked),
  }
}

const assertOnlyTheOldOneRuns = (id: string, before: ReadonlyArray<unknown>, oldTerminal: string | undefined) =>
  Effect.gen(function* () {
    assert.deepStrictEqual(yield* carrier(id), before)
    const [current, candidate] = yield* processes(id)
    assert.deepStrictEqual([current?.harness, current?.endReason], ["pi", null])
    assert.deepStrictEqual([candidate?.harness, candidate?.endReason], ["claude", "launch_failed"])
    const closed = (yield* (yield* FakeRuntime).callsTo("close")).map((call) => call.terminal)
    assert.isNotEmpty(closed)
    assert.notInclude(closed, oldTerminal)
  })

test(
  "a handoff given up while the new harness starts ends only the candidate and closes its terminal",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const { sessions, sessionStore, id } = yield* idleSession(yield* makeRepository)
    const before = yield* carrier(id)
    const old = terminalOf((yield* sessionStore.getSession(id))!)!
    const opening = yield* runtime.hold("open")
    const handing = yield* Effect.forkChild(sessions.handoff(id, { harness: "claude" }, { type: "user" }))
    yield* opening.reached
    handing.interruptUnsafe()
    yield* opening.release()
    yield* Fiber.await(handing)
    yield* assertOnlyTheOldOneRuns(id, before, old.target.id)
  }),
  { hooked: ["pi", "claude"] },
)

const busy = lockHeldFor()

test(
  "a handoff given up while the switch waits for the session's lock ends only the candidate and closes its terminal",
  Effect.gen(function* () {
    const { sessions, sessionStore, id } = yield* idleSession(yield* makeRepository)
    yield* readyCandidates
    const before = yield* carrier(id)
    const old = terminalOf((yield* sessionStore.getSession(id))!)!
    yield* busy.hold(id)
    const handing = yield* Effect.forkChild(sessions.handoff(id, { harness: "claude" }, { type: "user" }))
    yield* busy.asked
    yield* Fiber.interrupt(handing)
    yield* assertOnlyTheOldOneRuns(id, before, old.target.id)
  }),
  { hooked: ["pi", "claude"], sessionLocks: busy.sessionLocks },
)

test(
  "whoever asked for a handoff goes away while the old terminal closes: the old process still ends",
  Effect.gen(function* () {
    const runtime = yield* FakeRuntime
    const { sessions, sessionStore, id } = yield* idleSession(yield* makeRepository)
    yield* readyCandidates
    const old = terminalOf((yield* sessionStore.getSession(id))!)!
    const closing = yield* runtime.hold("close", old.target.id)
    const handing = yield* Effect.forkChild(sessions.handoff(id, { harness: "claude" }, { type: "user" }))
    yield* closing.reached
    handing.interruptUnsafe()
    yield* closing.release()
    yield* Fiber.await(handing)

    const [ended, current] = yield* processes(id)
    assert.deepStrictEqual([ended?.harness, ended?.endReason], ["pi", "handoff"])
    assert.deepStrictEqual([current?.harness, current?.endReason], ["claude", null])
    assert.deepStrictEqual(yield* carrier(id), [{ harness: "claude", process: current!.id }])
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
