import { assert } from "@effect/vitest"
import { asCli, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { HARNESSES, PULLING_PI } from "@vibest/core/fakes/harnesses"
import { until, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Effect, Fiber } from "effect"

const steer = (repo: string, id: string) =>
  Effect.flatMap(
    Effect.flatMap(client, (c) => asCli(c, repo)),
    (user) =>
      user["server.session"]["session.send"]({
        headers: {},
        params: { sessionId: id },
        payload: { text: "a steer", delivery: "steer" },
      }),
  )

test(
  "a steer to a working session of a pulling harness is stored as a steer and interrupts nothing",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id, sessionStore, inboxStore } = yield* runWorking(repo, "pulling-pi")
    const execution = yield* sessionStore.openExecution(id)
    assert.isDefined(execution)

    yield* steer(repo, id)

    assert.deepStrictEqual(
      (yield* inboxStore.pendingInbox(id)).map((r) => [r.text, r.delivery]),
      [["a steer", "steer"]],
    )
    assert.strictEqual(yield* sessionStore.openExecution(id), execution)
  }),
  { harnesses: [...HARNESSES, PULLING_PI] },
)

test(
  "a steer to a working session of a harness that cannot take it mid-turn interrupts the execution first",
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const repo = yield* makeRepository
    const { id, sessionStore } = yield* runWorking(repo, "claude")
    const sending = yield* Effect.forkChild(steer(repo, id))
    yield* untilVirtual(herdr.callsTo("send"), (calls) => calls.some((c) => c.keys !== undefined))
    yield* writeEnd(id, "claude", { type: "execution.end", reply: "", interrupted: true })
    yield* Fiber.join(sending)
    const sends = yield* until(herdr.callsTo("send"), (calls) => calls.length >= 2)
    assert.deepStrictEqual(
      sends.map((c) => c.keys ?? c.text),
      [["esc"], "a steer"],
    )
    assert.strictEqual((yield* sessionStore.latestReply(id))?.outcome, "interrupted")
  }),
)
