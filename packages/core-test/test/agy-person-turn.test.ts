import { assert, describe } from "@effect/vitest"
import { executionStateOf } from "@vibest/core/database/rows"
import { projectOf } from "@vibest/core/fakes/directory"
import { AGY } from "@vibest/core/fakes/harnesses"
import { untilVirtual } from "@vibest/core/fakes/observe"
import { Integration } from "@vibest/core/harness/integration"
import { Session } from "@vibest/core/session"
import { SessionStore } from "@vibest/core/session/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { KIND as RUNTIME } from "@vibest/runtime-herdr/terminal-runtime"
import { makeRepository } from "@vibest/testkit/session"
import { test } from "@vibest/testkit/sessions-helpers"
import { Effect } from "effect"

describe.concurrent("agy person turn", () => {
  test(
    "agy with no status: a person turn's prompt hook without text opens an execution, a queued message waits for its end hook and is then typed",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const sessions = yield* Session.Service
      const sessionStore = yield* SessionStore.Service
      const integration = yield* Integration.Service
      const terminal = "test/agy-person"
      yield* herdr.seedAgent(terminal)
      yield* herdr.updateAgent(terminal, (a) => ({ ...a, status: "unknown", registerPrompt: false }))

      const { sessionId: id } = yield* sessionStore.startRoot(
        yield* projectOf(yield* makeRepository),
        "agy",
        { runtime: RUNTIME, target: { id: terminal } },
        { agent: "coordinator" },
      )

      const who = { id, harness: AGY.id }
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation" }))
      yield* integration.prompt(who, JSON.stringify({ hookEventName: "PreInvocation" }))
      const opened = yield* sessionStore.openExecution(id)
      assert.strictEqual(opened, 1)

      const typed = Effect.map(herdr.callsTo("send"), (calls) =>
        calls.some((c) => c.terminal === terminal && c.text?.includes("queued for agy") === true),
      )

      yield* sessions.send(id, "queued for agy")

      for (let i = 0; i < 20; i++) yield* untilVirtual(Effect.succeed(0), () => true)
      assert.isFalse(yield* typed)
      yield* integration.executionEnd(who, JSON.stringify({ hookEventName: "Stop" }))
      assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
      yield* untilVirtual(typed, (sent) => sent)
    }),
  )
})
