import { assert, describe } from "@effect/vitest"
import { restartAutomations, restartSessions, type TestServices } from "@vibest/cli/fakes/session"
import { idleSession, sessionWorktree, runInput, sqlNotices, test } from "@vibest/cli/fakes/sessions-helpers"
import { AutomationService, FIRST_CHECK_WAIT } from "@vibest/core/automation/service"
import { Admission } from "@vibest/core/dispatch/admission"
import { projectOf } from "@vibest/core/fakes/directory"
import { AGY, CLAUDE, PI } from "@vibest/core/fakes/harnesses"
import { until, processEnds, settled } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Identity } from "@vibest/core/identity"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime, type HoldMethod } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import type { SessionId } from "@vibest/schema/id"
import { Deferred, Duration, Effect, FileSystem } from "effect"
import { SqlClient } from "effect/sql"
import { TestClock } from "effect/testing"

const nextVibestd = (done: Effect.Effect<boolean, never, TestServices>) =>
  Effect.gen(function* () {
    const next = yield* restartSessions
    yield* until(done, (yes) => yes)
    yield* until(next.inMemory, (m) => m.locks === 0)

    return next
  })

const heldAt = <A, E, R, R2>(
  method: HoldMethod,
  target: string | undefined,
  start: Effect.Effect<unknown, never, R2>,
  body: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const held = yield* (yield* FakeRuntime).hold(method, target)
    yield* start
    yield* held.reached

    return yield* body.pipe(Effect.ensuring(held.release("unreachable")))
  })

describe.concurrent("after a vibestd stop", () => {
  const cutOffRun = <A, E, R>(body: (id: SessionId) => Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* sessionStore.startRoot(
        yield* projectOf(repo),
        "pi",
        {
          runtime: RUNTIME,
          target: { id: "test/coord" },
        },
        { agent: "coordinator" },
      )
      const ran = yield* Deferred.make<SessionId>()

      return yield* heldAt(
        "open",
        undefined,
        Effect.flatMap(Session.Service, (sessions) =>
          runInput(repo).pipe(
            Effect.flatMap(sessions.run),
            Effect.flatMap(({ sessionId }) => Deferred.succeed(ran, sessionId)),
            Effect.orDie,
          ),
        ),
        Effect.flatMap(Deferred.await(ran), body),
      )
    })

  test(
    "a run cut off before its terminal is a failed start: launch_failed, its execution not_started, one notice to its creator, not archived with its worktree kept, and its next send starts it",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const sql = yield* SqlClient.SqlClient

      const { id, next } = yield* cutOffRun((id) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const worktree = yield* sessionWorktree(id)
          const next = yield* nextVibestd(Effect.map(sqlNotices(id), (n) => n.length > 0))
          assert.deepStrictEqual(yield* processEnds(id), ["launch_failed"])
          assert.isTrue(yield* fs.exists(worktree))
          const notices = yield* sqlNotices(id)
          assert.deepStrictEqual(notices, [
            `${id} (task) never finished starting (vibestd stopped while it started); its worktree is kept and its next input starts it.`,
          ])
          const row = (yield* sessionStore.getSession(id))!
          assert.isNull(row.endedAt)
          assert.strictEqual(row.lastExecution?.outcome, "not_started")

          return { id, next }
        }),
      )

      yield* settled
      yield* until(next.inMemory, (m) => m.locks === 0)
      assert.deepStrictEqual(yield* processEnds(id), ["launch_failed"])
      assert.deepStrictEqual(yield* sql`SELECT outcome FROM execution WHERE session_id = ${id}`, [
        { outcome: "not_started" },
      ])

      yield* next.send(id, "again")
      yield* until(sessionStore.getSession(id), (r) => r?.process?.endReason === null && r.process.placedAt !== null)
    }),
  )

  test(
    "a start cut off right after its admission committed is settled once: one launch_failed process, one not_started execution, its first input dropped and one notice",
    Effect.gen(function* () {
      const sessionStore = yield* SessionStore.Service
      const sql = yield* SqlClient.SqlClient
      yield* (yield* FakeRuntime).seedAgent("test/coord")
      yield* (yield* Admission.Service).configure([{ max: 1 }])
      const { sessionId: id } = yield* (yield* Session.Service).run(yield* runInput(yield* makeRepository))
      yield* until(sessionStore.waitQueue(id), (ids) => ids.length === 1)
      const { harness, runtime } = (yield* sessionStore.getSession(id))!.choice
      yield* sessionStore.admitProcess(id, { harness, runtime }, undefined)
      yield* nextVibestd(Effect.map(sqlNotices(id), (n) => n.length > 0))

      assert.deepStrictEqual(yield* processEnds(id), ["launch_failed"])
      assert.deepStrictEqual(yield* sql`SELECT outcome FROM execution WHERE session_id = ${id}`, [
        { outcome: "not_started" },
      ])
      assert.lengthOf(yield* sqlNotices(id), 1)
      assert.deepStrictEqual(yield* sessionStore.waitQueue(id), [])
    }),
    { hooked: ["pi"] },
  )

  const admittedAfterRestart = (beforeReconcileLists: boolean) =>
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* idleSession(yield* makeRepository)
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      yield* sessions.check(id)
      assert.deepStrictEqual(yield* processEnds(id), ["exited"])
      const { harness, runtime } = (yield* sessionStore.getSession(id))!.choice
      const admit = sessionStore.admitProcess(id, { harness, runtime }, undefined)
      const reconciled = (next: Session.Interface) => until(next.inMemory, (m) => m.reconciles >= 1)
      const restarted = yield* Deferred.make<Session.Interface>()
      const restart = Effect.flatMap(restartSessions, (next) => Deferred.succeed(restarted, next)).pipe(Effect.orDie)

      if (beforeReconcileLists) yield* heldAt("present", undefined, restart, admit)
      else
        yield* Effect.andThen(
          restart,
          Effect.flatMap(Deferred.await(restarted), (next) => Effect.andThen(reconciled(next), admit)),
        )

      const next = yield* Deferred.await(restarted)
      yield* reconciled(next)
      yield* next.check(id)
      const process = (yield* sessionStore.getSession(id))!.process
      assert.deepStrictEqual([process?.id, process?.placedAt ?? null, process?.endReason ?? null], [2, null, null])
      assert.deepStrictEqual(yield* processEnds(id), ["exited"])
    })

  test(
    "a process this vibestd admitted before its startup reconcile lists the sessions is left to its start",
    admittedAfterRestart(true),
    { hooked: ["pi"] },
  )

  test(
    "a process this vibestd admitted after its startup reconcile is left to its start by any later check",
    admittedAfterRestart(false),
    { hooked: ["pi"] },
  )

  const overdueCheckIn = (id: SessionId) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient

      const { automationId } = yield* (yield* AutomationService.Service).create({
        name: "check-in",
        projectId: (yield* (yield* SessionStore.Service).getSession(id))!.projectId,
        actor: { type: "session", environmentId: (yield* Identity.Service).id, sessionId: id },
        trigger: { type: "every", every: "5 minutes" },
        action: { type: "prompt", prompt: "check in" },
      })

      yield* sql`UPDATE automation SET next_due_at = 0`

      return automationId
    })

  test(
    "an automation that came due while vibestd was stopped wakes its session, whose terminal is gone, once",
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const herdr = yield* FakeRuntime
      const { id } = yield* idleSession(yield* makeRepository)
      yield* overdueCheckIn(id)
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      const opens = (yield* herdr.callsTo("open")).length
      yield* restartAutomations

      const sent = yield* until(
        sql<{ status: string }>`SELECT status FROM inbox WHERE recipient_session_id = ${id} AND text LIKE '%check in%'`,
        (rows) => rows.length > 0 && rows.every((row) => row.status === "delivered" || row.status === "failed"),
      )

      assert.deepStrictEqual(sent, [{ status: "delivered" }])
      assert.lengthOf(yield* herdr.callsTo("open"), opens + 1)
    }),
    { hooked: ["pi"] },
  )

  test(
    "a terminal that never answers the first check of another session holds a due automation for 30 seconds only",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const repo = yield* makeRepository
      const { id } = yield* idleSession(repo)
      const silent = yield* idleSession(repo)
      const automationId = yield* overdueCheckIn(id)

      const typed = Effect.map(
        herdr.callsTo("send"),
        (calls) => calls.filter((c) => c.text?.includes("check in")).length,
      )

      const held = yield* herdr.hold("present", silent.id)
      const automations = yield* restartAutomations
      yield* held.reached
      yield* TestClock.adjust(Duration.subtract(FIRST_CHECK_WAIT, Duration.seconds(1)))
      assert.strictEqual((yield* automations.get(automationId)).runCount, 0)
      yield* TestClock.adjust("1 second")
      yield* until(typed, (n) => n === 1)
      yield* held.release()
      yield* settled
      assert.strictEqual((yield* automations.get(automationId)).runCount, 1)
      assert.strictEqual(yield* typed, 1)
    }),
    { hooked: ["pi"] },
  )

  test(
    "a resume cut off before its terminal falls back to its previous start and keeps its worktree",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const { id, sessions, sessionStore } = yield* idleSession(yield* makeRepository)
      const before = (yield* sessionStore.getSession(id))!
      yield* herdr.updateAgent(id, (a) => ({ ...a, alive: false }))
      yield* sessions.check(id)
      yield* heldAt(
        "open",
        id,
        sessions.send(id, "next").pipe(Effect.orDie),
        Effect.gen(function* () {
          assert.isNull((yield* sessionStore.getSession(id))!.process?.placedAt ?? null)
          const cutOff = (texts: ReadonlyArray<string>) => texts.find((t) => t.includes("never finished starting"))
          yield* nextVibestd(Effect.map(sqlNotices(id), (n) => cutOff(n) !== undefined))
          assert.deepStrictEqual(yield* processEnds(id), ["exited", "launch_failed"])
          const after = (yield* sessionStore.getSession(id))!
          assert.deepStrictEqual(
            [after.process?.terminal ?? null, after.process?.placedAt ?? null],
            [before.process?.terminal ?? null, before.process?.placedAt ?? null],
          )
          assert.isTrue(yield* fs.exists(yield* sessionWorktree(id)))
          assert.match(
            cutOff(yield* sqlNotices(id))!,
            /never finished starting \(vibestd stopped while it started\); its worktree is kept and its next input starts it\.$/,
          )
        }),
      )
    }),
    { hooked: ["pi"], harnesses: [{ ...PI, delivery: "pull" }, CLAUDE, AGY] },
  )
})
