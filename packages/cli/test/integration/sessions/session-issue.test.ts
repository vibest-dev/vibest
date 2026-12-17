import { assert, describe } from "@effect/vitest"
import { runInput, test } from "@vibest/cli/fakes/sessions-helpers"
import { projectOf } from "@vibest/core/fakes/directory"
import { until } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { IssueStore } from "@vibest/core/issue/store"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Effect } from "effect"

const USER = { type: "user" } as const

describe.concurrent("vibest run --issue", () => {
  test(
    "links the new session to the issue and names the issue in its session facts; an unknown issue starts nothing",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const issues = yield* IssueStore.Service
      const { environmentId } = yield* SessionStore.Service
      const repo = yield* makeRepository
      const projectId = yield* projectOf(repo)
      yield* herdr.seedAgent("test/coord")
      yield* issues.create(projectId, { title: "Ship the board" }, USER)
      yield* issues.create(projectId, { title: "Other work", status: "blocked" }, USER)

      const { sessionId: id } = yield* sessions.run({ ...(yield* runInput(repo)), issue: "I-1" })

      assert.deepStrictEqual((yield* issues.get(projectId, "1")).sessions, [{ sessionId: id, environmentId }])
      const opens = yield* until(herdr.callsTo("open"), (calls) => calls.some((c) => c.env?.VIBEST_SESSION_ID === id))
      const argv = opens.find((c) => c.env?.VIBEST_SESSION_ID === id)!.argv
      const prompt = argv[argv.indexOf("--append-system-prompt") + 1]!
      assert.include(prompt, "- Issue: I-1 (Ship the board). Keep its status current with `vibest issue update 1")
      assert.include(prompt, "  - I-2 [blocked] Other work")

      const refused = yield* Effect.flip(sessions.run({ ...(yield* runInput(repo)), issue: "I-9" }))
      assert.strictEqual(refused._tag, "IssueNotFound")
      assert.deepStrictEqual((yield* issues.get(projectId, "1")).sessions, [{ sessionId: id, environmentId }])
    }),
  )
})
