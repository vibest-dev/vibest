import { assert, describe } from "@effect/vitest"
import { runInput, sessionWorktree, sqlNotices, test } from "@vibest/cli/fakes/sessions-helpers"
import { exitedAt } from "@vibest/core/database/rows"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { WorktreeSetup } from "@vibest/core/worktree/setup"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Deferred, Effect, FileSystem } from "effect"

const setupWith = (outcome: Effect.Effect<void, WorktreeSetup.SetupFailed>) => {
  const ran: Array<string> = []

  const worktreeSetup: WorktreeSetup.Interface["run"] = ({ directory }) =>
    Effect.suspend(() => {
      ran.push(directory)

      return outcome
    })

  return { ran, options: { worktreeSetup } }
}

describe.concurrent("Session", () => {
  const failing = setupWith(
    Effect.fail(new WorktreeSetup.SetupFailed({ message: "the setup command exited 1: pnpm install" })),
  )

  test(
    "a failed setup command starts no agent and tells the creator; the next message starts the agent in the kept worktree",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const input = yield* runInput(yield* makeRepository)
      const { sessionId: id } = yield* sessions.run(input)
      yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)
      const worktree = yield* sessionWorktree(id)
      assert.deepStrictEqual(failing.ran, [worktree])
      assert.include((yield* sqlNotices(id)).at(-1), "failed to start pi: the setup command exited 1: pnpm install")
      assert.lengthOf(yield* herdr.callsTo("open"), 0)
      assert.isTrue(yield* fs.exists(worktree))
      yield* sessions.send(id, "do it", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: input.parentSessionId,
      })
      yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
      assert.lengthOf(failing.ran, 1)
    }),
    failing.options,
  )

  const finished = Deferred.makeUnsafe<void>()
  const waiting = setupWith(Deferred.await(finished))
  test(
    "the agent starts after the setup command, which a session sharing the directory does not run again",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const input = yield* runInput(yield* makeRepository)
      const { sessionId: id } = yield* sessions.run(input)
      yield* until(
        Effect.sync(() => waiting.ran.length),
        (count) => count === 1,
      )
      assert.lengthOf(yield* herdr.callsTo("open"), 0)
      yield* Deferred.succeed(finished, undefined)
      yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
      const { sessionId: other } = yield* sessions.run({ ...input, worktree: id })
      yield* until(sessionStore.getSession(other), (row) => (row?.process?.placedAt ?? null) !== null)
      assert.deepStrictEqual(waiting.ran, [yield* sessionWorktree(id)])
    }),
    waiting.options,
  )
})
