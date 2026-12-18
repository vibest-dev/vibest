import { assert } from "@effect/vitest"
import { asCli, client, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { HARNESSES, PULLING_PI } from "@vibest/core/fakes/harnesses"
import { untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import { Effect, Fiber } from "effect"
import { SqlClient } from "effect/sql"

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
  "a steer to a working session of a typed harness that takes typed text mid-turn is typed into the open execution, interrupting nothing",
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const repo = yield* makeRepository
    const { id, sessionStore, inboxStore } = yield* runWorking(repo, "grok")
    const execution = yield* sessionStore.openExecution(id)
    assert.isDefined(execution)
    const before = (yield* herdr.callsTo("send")).length

    yield* steer(repo, id)
    yield* untilVirtual(inboxStore.inboxWithStatus(id, "delivered"), (rows) => rows.length > 0)

    const sent = (yield* herdr.callsTo("send")).slice(before)
    assert.deepStrictEqual(
      sent.map((c) => c.keys ?? c.text),
      ["Steer: arrived while you worked.\n\na steer"],
    )
    const sql = yield* SqlClient.SqlClient
    assert.deepStrictEqual(
      yield* sql`SELECT text, status, recipient_execution_id AS execution FROM inbox WHERE recipient_session_id = ${id} AND delivery = 'steer'`,
      [{ text: "a steer", status: "delivered", execution }],
    )
    assert.strictEqual(yield* sessionStore.openExecution(id), execution)
  }),
)

test(
  "a steer to a working session of a typed harness that cannot take typed text mid-turn (agy) interrupts the execution first",
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const repo = yield* makeRepository
    const { id, sessionStore } = yield* runWorking(repo, "claude")
    const sending = yield* Effect.forkChild(steer(repo, id))
    yield* untilVirtual(herdr.callsTo("send"), (calls) => calls.some((c) => c.keys !== undefined))
    yield* writeEnd(id, "claude", { type: "execution.end", reply: "", interrupted: true })
    yield* Fiber.join(sending)
    assert.deepStrictEqual(
      (yield* herdr.callsTo("send")).map((c) => c.keys ?? c.text),
      [["esc"], "a steer"],
    )
    assert.strictEqual((yield* sessionStore.latestReply(id))?.outcome, "interrupted")
  }),
)
