import { assert } from "@effect/vitest"
import { asCli, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Effect } from "effect"

test(
  "a steer to a working session is stored as a steer and interrupts nothing: the execution stays open",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id, sessionStore, inboxStore } = yield* runWorking(repo, "pi")
    const execution = yield* sessionStore.openExecution(id)
    assert.isDefined(execution)
    const user = yield* asCli(yield* client, repo)

    yield* user["server.session"]["session.send"]({
      headers: {},
      params: { sessionId: id },
      payload: { text: "a steer", delivery: "steer" },
    })

    assert.deepStrictEqual(
      (yield* inboxStore.pendingInbox(id)).map((r) => [r.text, r.delivery]),
      [["a steer", "steer"]],
    )
    assert.strictEqual(yield* sessionStore.openExecution(id), execution)
    assert.notStrictEqual((yield* sessionStore.latestReply(id))?.outcome, "interrupted")
  }),
)
