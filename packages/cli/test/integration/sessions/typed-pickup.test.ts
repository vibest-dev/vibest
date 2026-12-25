import { assert, describe } from "@effect/vitest"
import { runWorking, test } from "@vibest/cli/fakes/sessions-helpers"
import { executionStateOf } from "@vibest/core/database/rows"
import { replyOf, settled, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Integration } from "@vibest/core/harness/integration"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Effect } from "effect"
import { TestClock } from "effect/testing"

const idleGrok = Effect.gen(function* () {
  const rt = yield* FakeRuntime
  const integration = yield* Integration.Service
  const { id, sessions, sessionStore, inboxStore } = yield* runWorking(yield* makeRepository, "grok")
  yield* writeEnd(id, "grok", { text: "status: completed" })
  yield* rt.endExecution(id)
  yield* sessions.check(id)
  yield* settled
  yield* rt.updateAgent(id, (agent) => ({ ...agent, registerPrompt: false }))
  const who = { id, harness: "grok", process: yield* sessionStore.currentProcessId(id) }

  return {
    held: rt.hold("send", id),
    send: (text: string) => sessions.send(id, text),
    reports: (prompt: string) =>
      integration.prompt(who, JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt })),
    ends: (reply: string) =>
      integration.executionEnd(
        who,
        JSON.stringify({ hook_event_name: "Stop", reason: "end_turn", lastAssistantMessage: reply }),
      ),
    typed: untilVirtual(sessions.inMemory, (memory) => memory.locks === 0),
    confirmTimeout: Effect.andThen(TestClock.adjust("9 seconds"), sessions.check(id)),
    state: Effect.map(sessionStore.getSession(id), (session) => executionStateOf(session!)),
    reply: replyOf(id),
    waiting: Effect.map(inboxStore.undeliveredTo(id), (rows) => rows.map(({ text }) => text)),
  }
})

describe.concurrent("a message typed into a harness", () => {
  test(
    "a report that comes while the runtime still types the message is that message's: it runs past the confirm timeout, and the next message arrives after its end",
    Effect.gen(function* () {
      const grok = yield* idleGrok

      for (const text of ["FIRST LONG", "SECOND LONG"]) {
        const held = yield* grok.held
        yield* grok.send(text)
        yield* held.reached
        yield* grok.reports(text)
        yield* held.release()
        yield* grok.typed
        yield* grok.confirmTimeout
        assert.strictEqual(yield* grok.state, "open")
        yield* grok.ends(`did ${text}`)
        assert.strictEqual(yield* grok.state, "completed")
        assert.strictEqual(yield* grok.reply, `did ${text}`)
        assert.deepStrictEqual(yield* grok.waiting, [])
      }
    }),
    { hooked: ["grok"] },
  )

  test(
    "a report that comes after the confirm timeout still gets its reply, and holds neither the next message nor its own place among the waiting ones",
    Effect.gen(function* () {
      const grok = yield* idleGrok

      const take = (text: string) =>
        Effect.gen(function* () {
          const held = yield* grok.held
          yield* grok.send(text)
          yield* held.reached
          yield* held.release()
          yield* grok.typed
        })

      yield* take("SLOW")
      yield* grok.confirmTimeout
      assert.strictEqual(yield* grok.state, "not_started")
      yield* grok.reports("SLOW")
      yield* grok.ends("did SLOW")
      assert.strictEqual(yield* grok.state, "completed")
      assert.strictEqual(yield* grok.reply, "did SLOW")

      yield* take("NEXT")
      yield* grok.reports("NEXT")
      yield* grok.ends("did NEXT")
      assert.strictEqual(yield* grok.reply, "did NEXT")
      assert.deepStrictEqual(yield* grok.waiting, [])
    }),
    { hooked: ["grok"] },
  )
})
