import { assert, describe } from "@effect/vitest"
import { runWorking, test } from "@vibest/cli/fakes/sessions-helpers"
import { executionStateOf } from "@vibest/core/database/rows"
import { replyOf, settled, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Effect } from "effect"
import { TestClock } from "effect/testing"

describe.concurrent("a message typed into a harness", () => {
  test(
    "grok reports a message while the runtime still types it: the execution is that message's, runs past the confirm timeout, and the next message arrives after its end",
    Effect.gen(function* () {
      const rt = yield* FakeRuntime
      const integration = yield* Integration.Service
      const { id, sessions, sessionStore, inboxStore } = yield* runWorking(yield* makeRepository, "grok")
      yield* writeEnd(id, "grok", { text: "status: completed" })
      yield* rt.endExecution(id)
      yield* sessions.check(id)
      yield* settled
      yield* rt.updateAgent(id, (agent) => ({ ...agent, registerPrompt: false }))
      const who = { id, harness: "grok", process: yield* sessionStore.currentProcessId(id) }

      for (const text of ["FIRST LONG", "SECOND LONG"]) {
        const held = yield* rt.hold("send", id)
        yield* sessions.send(id, text)
        yield* held.reached
        yield* integration.prompt(who, JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: text }))
        yield* held.release()
        yield* untilVirtual(sessions.inMemory, (memory) => memory.locks === 0)
        yield* TestClock.adjust("9 seconds")
        yield* sessions.check(id)
        assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "open")
        yield* integration.executionEnd(
          who,
          JSON.stringify({ hook_event_name: "Stop", reason: "end_turn", lastAssistantMessage: `did ${text}` }),
        )
        assert.strictEqual(executionStateOf((yield* sessionStore.getSession(id))!), "completed")
        assert.strictEqual(yield* replyOf(id), `did ${text}`)
        assert.deepStrictEqual(yield* inboxStore.pendingInbox(id), [])
      }
    }),
    { hooked: ["grok"] },
  )
})
