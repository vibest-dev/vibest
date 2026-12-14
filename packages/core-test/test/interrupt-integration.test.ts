import { assert, describe } from "@effect/vitest"
import { runWorking, test } from "@vibest/cli/fakes/sessions-helpers"
import { PI } from "@vibest/core/fakes/harnesses"
import { writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Inbox } from "@vibest/core/inbox"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Effect, Fiber, Option, Stream } from "effect"

describe.concurrent("interrupt by the integration", () => {
  test(
    "a harness its integration interrupts gets the interrupt on its inbox stream and no key, and vibest interrupt waits for the interrupted execution end",
    Effect.gen(function* () {
      const herdr = yield* FakeRuntime
      const inbox = yield* Inbox.Service
      const { id, sessions, sessionStore } = yield* runWorking(yield* makeRepository)
      const terminal = (yield* herdr.terminalOf(id))?.id

      const signal = yield* Effect.forkChild(
        inbox.stream(id, undefined).pipe(
          Stream.filter((s) => s.type === "interrupt"),
          Stream.runHead,
        ),
      )

      const stop = yield* Effect.forkChild(sessions.interrupt(id))
      const told = yield* Fiber.join(signal)
      assert.deepStrictEqual(Option.getOrUndefined(told), {
        type: "interrupt",
        executionId: (yield* sessionStore.openExecution(id))!,
      })
      yield* writeEnd(id, "pi", { reply: "", interrupted: true })
      yield* herdr.endExecution(id)
      yield* Fiber.join(stop)
      assert.strictEqual((yield* sessionStore.latestReply(id))?.outcome, "interrupted")
      const keys = (yield* herdr.callsTo("send")).filter((c) => c.terminal === terminal && c.keys !== undefined)
      assert.deepStrictEqual(keys, [])
    }),
    { harnesses: [{ ...PI, interrupt: "integration" }] },
  )
})
