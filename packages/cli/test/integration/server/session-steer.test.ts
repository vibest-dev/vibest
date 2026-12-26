import { assert } from "@effect/vitest"
import { asCli, client, failureTag, test } from "@vibest/cli/fakes/rpc-helpers"
import { runWorking } from "@vibest/cli/fakes/sessions-helpers"
import { HARNESSES, PULLING_PI } from "@vibest/core/fakes/harnesses"
import { joinVirtual, until, untilVirtual, writeEnd } from "@vibest/core/fakes/observe"
import { makeRepository } from "@vibest/core/fakes/repository"
import { Inbox } from "@vibest/core/inbox"
import { InboxStore } from "@vibest/core/inbox/store"
import { FakeRuntime } from "@vibest/plugin/fakes/fake-runtime"
import type { InboxSignal, Session } from "@vibest/schema/session"
import { Effect, Fiber, Stream } from "effect"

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

    const ack = yield* steer(repo, id)

    assert.isUndefined(ack.message)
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
    const ack = yield* Fiber.join(sending)
    assert.isUndefined(ack.message)
    const sends = yield* until(herdr.callsTo("send"), (calls) => calls.length >= 2)
    assert.deepStrictEqual(
      sends.map((c) => c.keys ?? c.text),
      [["esc"], "a steer"],
    )
    assert.strictEqual((yield* sessionStore.latestReply(id))?.outcome, "interrupted")
  }),
)

test(
  "a steer whose interrupt is not confirmed returns the interrupt message and leaves the execution open",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id, sessionStore } = yield* runWorking(repo, "claude")
    const open = yield* sessionStore.openExecution(id)
    const ack = yield* joinVirtual(steer(repo, id))
    assert.include(ack.message ?? "", "did not confirm the interrupt within 10s")
    assert.strictEqual(yield* sessionStore.openExecution(id), open)
  }),
  { interruptIgnored: true },
)

const waitingThenSteered = (repo: string, id: Session.Id) =>
  Effect.gen(function* () {
    const inboxStore = yield* InboxStore.Service
    const user = (yield* asCli(yield* client, repo))["server.session"]
    yield* inboxStore.sendOnce(id, "for later")
    yield* inboxStore.sendOnce(id, "send this now")
    const inboxId = (yield* inboxStore.pendingInbox(id)).find((row) => row.text === "send this now")!.id

    return user["experimental.session.inbox.update"]({
      params: { sessionId: id, inboxId },
      payload: { delivery: "steer" },
    })
  })

test(
  "a waiting message sent now is a steer that a pulling harness hears of, and one the agent has cannot be changed",
  Effect.gen(function* () {
    const repo = yield* makeRepository
    const { id, sessionStore, inboxStore } = yield* runWorking(repo, "pulling-pi")
    const execution = yield* sessionStore.openExecution(id)
    const steered = yield* waitingThenSteered(repo, id)
    const wakes: Array<InboxSignal> = []

    yield* (yield* Inbox.Service).stream(id, undefined).pipe(
      Stream.runForEach((signal) => Effect.sync(() => wakes.push(signal))),
      Effect.forkScoped,
    )
    yield* until(
      Effect.sync(() => wakes.length),
      (n) => n === 1,
    )
    yield* steered
    yield* until(
      Effect.sync(() => wakes.length),
      (n) => n === 2,
    )

    const waiting = yield* inboxStore.pendingInbox(id)
    assert.deepStrictEqual(
      waiting.map((row) => [row.text, row.delivery]),
      [
        ["send this now", "steer"],
        ["for later", "queue"],
      ],
    )
    assert.strictEqual(yield* sessionStore.openExecution(id), execution)

    yield* inboxStore.setInboxStatus(id, [waiting[0]!.id], "delivering", "pending")
    assert.strictEqual(failureTag(yield* Effect.exit(steered)), "InboxItemNotWaiting")
  }),
  { harnesses: [...HARNESSES, PULLING_PI] },
)

test(
  "a waiting message sent now interrupts a harness that cannot take it mid-turn, and is typed before the others",
  Effect.gen(function* () {
    const herdr = yield* FakeRuntime
    const repo = yield* makeRepository
    const { id } = yield* runWorking(repo, "claude")
    const changing = yield* Effect.forkChild(yield* waitingThenSteered(repo, id))
    yield* untilVirtual(herdr.callsTo("send"), (calls) => calls.some((c) => c.keys !== undefined))
    yield* writeEnd(id, "claude", { type: "execution.end", reply: "", interrupted: true })
    yield* Fiber.join(changing)
    const sends = yield* until(herdr.callsTo("send"), (calls) => calls.length >= 2)
    assert.deepStrictEqual(sends[0]?.keys, ["esc"])
    assert.match(sends[1]?.text ?? "", /^send this now/)
  }),
)
