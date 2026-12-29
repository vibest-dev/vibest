import { assert, it } from "@effect/vitest"
import { databaseWithBusAndSql, session, testIdentity } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { pathsLayer } from "@vibest/core/fakes/files"
import { inertSecret } from "@vibest/core/fakes/secret"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { Drain } from "@vibest/core/runtime/drain"
import { Secret } from "@vibest/core/secret/secret"
import { Attachments } from "@vibest/core/session/attachments"
import { HarnessStates } from "@vibest/core/session/harness-state"
import { SessionLocks } from "@vibest/core/session/locks"
import { unwrapped } from "@vibest/core/session/replies"
import { Sends } from "@vibest/core/session/sends"
import { SessionStore } from "@vibest/core/session/store"
import { Transcript } from "@vibest/core/session/transcript"
import { Session } from "@vibest/schema/session"
import { Effect, Fiber, Layer } from "effect"
import { TestClock } from "effect/testing"

const S = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")

const HELPER = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")

const unread = new Set<number>()

const layer = Sends.layer.pipe(
  Layer.provideMerge(SessionLocks.layer.pipe(Layer.provide(Drain.layer))),
  Layer.provideMerge(HarnessStates.layer),
  Layer.provideMerge(databaseWithBusAndSql(memorySqlOnly)),
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(Attachments.Service, {
        shown: (_session, { text }) => Effect.succeed({ text: unwrapped(text), files: [] }),
        remove: () => Effect.void,
      }),
      Layer.mock(Transcript.Service, {
        lacks: (_session, delivered) => Effect.sync(() => delivered.filter((id) => unread.has(id))),
      }),
      Layer.succeed(Secret.Service, inertSecret),
      pathsLayer(new Map()),
    ),
  ),
)

it.effect("a message that is being handed to the agent cannot be cancelled", () =>
  Effect.gen(function* () {
    const inbox = yield* InboxStore.Service
    const sends = yield* Sends.Service
    yield* (yield* SessionStore.Service).insertSession(session(S), yield* projectOf("r"))
    const { id } = (yield* inbox.sendOnce(S, "Then push"))!.row!

    const taking = yield* (yield* SessionLocks.Service).withLock(S)(
      Effect.gen(function* () {
        const taking = yield* Effect.forkChild(sends.cancel(S, id), { startImmediately: true })
        assert.strictEqual((yield* inbox.setInboxStatus(S, [id], "delivering", "pending")).length, 1)

        return taking
      }),
    )

    assert.strictEqual((yield* Effect.flip(Fiber.join(taking)))._tag, "InboxItemNotWaiting")
  }).pipe(Effect.provide(layer)),
)

const REVIEW = { name: "review", description: "Review the change", terminal: false }

const QUIT = { name: "quit", description: "", terminal: true }

it.effect("a command of the person waits like a message, is taken alone, and only between turns", () =>
  Effect.gen(function* () {
    const inbox = yield* InboxStore.Service
    const sends = yield* Sends.Service
    const store = yield* SessionStore.Service
    yield* store.insertSession(session(S), yield* projectOf("r"))

    const command = (name: string) => sends.command(S, { name, text: "the plan" })
    assert.strictEqual((yield* Effect.flip(command("review")))._tag, "CommandNotFound", "nothing is reported yet")
    yield* (yield* HarnessStates.Service).merge(S, 1, { commands: [REVIEW, QUIT] }, true)
    assert.strictEqual((yield* Effect.flip(command("quit")))._tag, "CommandNeedsTerminal")

    yield* sends.send(S, "First this")
    yield* command("review")
    yield* sends.send(S, "/nothing we know")
    yield* sends.send(S, "/review", { type: "plugin", plugin: "reminder" })
    assert.deepStrictEqual(
      (yield* sends.waiting(S)).map(({ payload }) => payload.text),
      ["First this", "/review the plan", "/nothing we know", "/review"],
    )

    const taken = Effect.gen(function* () {
      const rows = (yield* inbox.takeInbox(S, undefined))!.rows
      const ids = rows.map(({ id }) => id)
      const execution = yield* store.acceptClaim(S, ids)
      const [next] = yield* sends.waiting(S)

      if (next !== undefined) yield* sends.update(S, next.id, "steer")
      const steered = yield* inbox.takeInbox(S, undefined, "turn")
      yield* store.acceptClaim(S, steered?.rows.map(({ id }) => id) ?? [])
      yield* store.closeExecution(S, execution!, "completed")

      return [rows.map(({ text }) => unwrapped(text)), rows[0]?.command, steered?.rows.map(({ text }) => text)]
    })

    assert.deepStrictEqual(yield* taken, [["First this"], undefined, undefined], "a command does not go into a turn")
    assert.deepStrictEqual(yield* taken, [
      ["/review the plan"],
      { name: "review", text: "the plan" },
      ["/nothing we know"],
    ])
    yield* TestClock.adjust("6 minutes")
    assert.deepStrictEqual(yield* taken, [["/review"], undefined, undefined])
  }).pipe(Effect.provide(layer)),
)

it.effect("a message handed to the running turn stays in the list until the conversation has it or the turn ends", () =>
  Effect.gen(function* () {
    const inbox = yield* InboxStore.Service
    const sends = yield* Sends.Service
    const store = yield* SessionStore.Service
    yield* store.insertSession(session(S), yield* projectOf("r"))
    yield* sends.send(S, "Run the tests")
    yield* inbox.takeInbox(S, undefined)
    const [first] = yield* sends.waiting(S)
    const execution = yield* store.acceptClaim(S, [first!.id])

    yield* sends.send(S, "Also the docs", undefined, undefined, "steer")
    const [steer] = yield* sends.waiting(S)
    yield* inbox.takeInbox(S, undefined, "turn")
    yield* store.acceptClaim(S, [steer!.id])
    assert.isEmpty(yield* sends.waiting(S))

    unread.add(steer!.id)
    assert.deepStrictEqual(yield* sends.waiting(S), [steer!])
    assert.strictEqual((yield* Effect.flip(sends.cancel(S, steer!.id)))._tag, "InboxItemNotWaiting")

    yield* store.closeExecution(S, execution!, "completed")
    assert.isEmpty(yield* sends.waiting(S))
  }).pipe(Effect.ensuring(Effect.sync(() => unread.clear())), Effect.provide(layer)),
)

it("a text with a slash is a command only when its first word names one the program offers now", () => {
  const ran = (text: string, commands = [REVIEW, QUIT]) =>
    HarnessStates.commandIn({ usage: null, commands }, { sender: { type: "user" }, text })

  assert.deepStrictEqual(ran("/review the plan"), { name: "review", text: "the plan" })
  assert.isUndefined(ran("/review the plan", []))
  assert.isUndefined(ran("/Users/me/x is missing"))
  assert.isUndefined(ran("/unknown the plan"))
})

it.effect(
  "Send now changes the message where it waits, and an agent hears nothing of a message the person took back",
  () =>
    Effect.gen(function* () {
      const inbox = yield* InboxStore.Service
      const sends = yield* Sends.Service
      const store = yield* SessionStore.Service
      const project = yield* projectOf("r")
      yield* store.insertSession(session(S, { name: "Build" }), project)
      yield* store.insertSession(session(HELPER), project)
      yield* sends.send(S, "First this")
      yield* sends.send(S, "Then push", { type: "session", sessionId: HELPER, environmentId: testIdentity.id })
      const [, push] = yield* sends.waiting(S)

      yield* sends.update(S, push!.id, "steer")
      assert.deepStrictEqual(
        (yield* sends.waiting(S)).map(({ id, delivery }) => [id, delivery]),
        [
          [push!.id - 1, "queue"],
          [push!.id, "steer"],
        ],
      )

      yield* sends.cancel(S, push!.id)
      assert.strictEqual((yield* Effect.flip(sends.update(S, push!.id, "queue")))._tag, "InboxItemNotWaiting")
      assert.lengthOf(yield* sends.waiting(S), 1)
      assert.isEmpty(yield* inbox.pendingInbox(HELPER))
    }).pipe(Effect.provide(layer)),
)
