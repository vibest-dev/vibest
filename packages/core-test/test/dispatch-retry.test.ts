import { assert } from "@effect/vitest"
import { Admission } from "@vibest/core/dispatch/admission"
import { Session } from "@vibest/core/session"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { makeRepository } from "@vibest/testkit/session"
import { runInput, test } from "@vibest/testkit/sessions-helpers"
import { Effect } from "effect"

test(
  "a retried run with --env returns the session the first run started, even when that run took the last slot",
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    yield* (yield* FakeRuntime).seedAgent("test/coord")
    yield* (yield* Admission.Service).configure([{ max: 2 }])
    const input = { ...(yield* runInput(yield* makeRepository)), env: { A: "1" }, request: "req-1" }
    const first = yield* sessions.run(input)
    const retried = yield* sessions.run(input)
    assert.strictEqual(retried.sessionId, first.sessionId)
  }),
  { hooked: ["pi"] },
)
