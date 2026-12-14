import { assert, describe, it } from "@effect/vitest"
import { databaseWithBusAndSql, place, session } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { SessionStore } from "@vibest/core/session/store"
import { SessionId } from "@vibest/schema/id"
import { Effect } from "effect"
import { TestClock } from "effect/testing"

const ENTRY = { agent: "coordinator" } as const

describe("SessionStore.waitQueue", () => {
  it.effect("a message starts every not running, not archived session, root or child, unless it predates a stop", () =>
    Effect.gen(function* () {
      const store = yield* SessionStore.Service
      const inbox = yield* InboxStore.Service

      const root = (name: string) =>
        Effect.gen(function* () {
          return (yield* store.startRoot(yield* projectOf(name), "pi", place, ENTRY)).sessionId
        })

      const queued = (id: SessionId) => store.waitQueue(id).pipe(Effect.map((ids) => ids.includes(id)))

      const running = yield* root("running")
      yield* inbox.insertSend(running, "hi")
      assert.isFalse(yield* queued(running), "a running session")

      const exited = yield* root("exited")
      yield* store.endProcess(exited, "exited")
      assert.isFalse(yield* queued(exited), "an exited session with nothing pending")
      yield* inbox.insertSend(exited, "hi")
      assert.isTrue(yield* queued(exited), "an exited root session")

      const restarted = yield* root("restart")
      yield* store.endProcess(restarted, "restart")
      yield* inbox.insertSend(restarted, "hi")
      assert.isTrue(yield* queued(restarted), "a root session restarted by an update")

      const stopped = yield* root("stopped")
      yield* inbox.insertSend(stopped, "before")
      yield* TestClock.adjust("1 second")
      yield* store.stopProcess(stopped, { type: "user" })
      assert.isFalse(yield* queued(stopped), "a stopped session with only messages from before the stop")
      yield* TestClock.adjust("1 second")
      yield* inbox.insertSend(stopped, "after")
      assert.isTrue(yield* queued(stopped), "a stopped session sent a message after the stop")

      const archived = yield* root("archived")
      yield* store.endProcess(archived, "exited")
      yield* store.archive(archived)
      yield* inbox.insertSend(archived, "hi")
      assert.isFalse(yield* queued(archived), "an archived session")

      const unstarted = SessionId.make("ses_aaaaaaaaaaaa0000000000000A")
      yield* store.insertSession(session(unstarted, { terminal: null }), yield* projectOf("unstarted"), {
        cwd: "/w",
        task: "do it",
      })
      assert.isTrue(yield* queued(unstarted), "a session never started, with its task")

      const child = SessionId.make("ses_bbbbbbbbbbbb0000000000000B")
      yield* store.insertSession(session(child, { terminal: null }), yield* projectOf("exited"), {
        cwd: "/w",
        parentSessionId: exited,
      })
      assert.isFalse(yield* queued(child), "a session never started, with nothing pending")
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect(
    "the messages queued before a session's exit are the ones vibestd fails at start; a later one starts it",
    () =>
      Effect.gen(function* () {
        const store = yield* SessionStore.Service
        const inbox = yield* InboxStore.Service
        const id = (yield* store.startRoot(yield* projectOf("old"), "pi", place, ENTRY)).sessionId
        const before = (yield* inbox.insertSend(id, "before"))!
        yield* TestClock.adjust("1 second")
        yield* store.endProcess(id, "exited")
        yield* TestClock.adjust("1 second")
        yield* inbox.insertSend(id, "after")
        const exited = (yield* store.getSession(id))!.process!.endedAt!

        assert.deepStrictEqual(
          (yield* inbox.pendingBefore(id, exited)).map((row) => row.id),
          [before.id],
        )
        assert.deepStrictEqual(yield* store.waitQueue(id), [id])
      }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )
})
