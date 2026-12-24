import { assert, describe } from "@effect/vitest"
import { runInput, sessionWorktree, sqlNotices, test } from "@vibest/cli/fakes/sessions-helpers"
import { exitedAt } from "@vibest/core/database/rows"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import type { WorktreeSetup } from "@vibest/core/worktree/setup"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Deferred, Effect, FileSystem } from "effect"

describe.concurrent("Session", () => {
  test(
    "a failed setup starts no agent and tells the creator; the next message starts the agent in the kept worktree",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      yield* fs.makeDirectory(`${repo}/.vibest`)
      yield* fs.writeFileString(`${repo}/.vibest/vibest.json`, '{ "worktree": { "setup": 4 } }')
      const input = yield* runInput(repo)
      const { sessionId: id } = yield* sessions.run(input)
      yield* until(sessionStore.getSession(id), (row) => row !== undefined && exitedAt(row) !== null)
      assert.include((yield* sqlNotices(id)).at(-1), `failed to start pi: ${repo}/.vibest/vibest.json: `)
      assert.lengthOf(yield* herdr.callsTo("open"), 0)
      assert.isTrue(yield* fs.exists(yield* sessionWorktree(id)))
      yield* sessions.send(id, "do it", {
        type: "session",
        environmentId: sessionStore.environmentId,
        sessionId: input.parentSessionId,
      })
      yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
    }),
  )

  const ran: Array<WorktreeSetup.Target> = []
  const finished = Deferred.makeUnsafe<void>()

  const worktreeSetup: WorktreeSetup.Interface["run"] = (target) =>
    Effect.suspend(() => {
      ran.push(target)

      return Deferred.await(finished)
    })

  test(
    "the agent starts after the setup command, which a session sharing the directory does not run again",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const repo = yield* makeRepository
      const input = yield* runInput(repo)
      const { sessionId: id } = yield* sessions.run(input)
      yield* until(
        Effect.sync(() => ran.length),
        (count) => count === 1,
      )
      assert.lengthOf(yield* herdr.callsTo("open"), 0)
      yield* Deferred.succeed(finished, undefined)
      yield* until(sessionStore.getSession(id), (row) => (row?.process?.placedAt ?? null) !== null)
      const { sessionId: other } = yield* sessions.run({ ...input, worktree: id })
      yield* until(sessionStore.getSession(other), (row) => (row?.process?.placedAt ?? null) !== null)
      assert.deepStrictEqual(
        ran.map(({ checkout, directory }) => [checkout, directory]),
        [[repo, yield* sessionWorktree(id)]],
      )
    }),
    { worktreeSetup },
  )
})
