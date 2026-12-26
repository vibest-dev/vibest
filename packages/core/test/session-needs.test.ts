import { assert, describe, it } from "@effect/vitest"
import { AttentionStore } from "@vibest/core/attention/store"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { Config } from "@vibest/core/config"
import { Database } from "@vibest/core/database/database"
import { session, testIdentity, testIdentityLayer } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { harnessesLayer, PI } from "@vibest/core/fakes/harnesses"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { RemoteStore } from "@vibest/core/remote/store"
import { HarnessStates } from "@vibest/core/session/harness-state"
import { needsOf } from "@vibest/core/session/infos"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { Session } from "@vibest/schema/session"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const LEAD = Session.Id.make("ses_ffffffffffff0aaaaaaaaaaaaa")
const HELPER = Session.Id.make("ses_ffffffffffff0bbbbbbbbbbbbb")
const lead = { type: "session", environmentId: testIdentity.id, sessionId: LEAD } as const

const memory = () =>
  AttentionStore.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(ProjectStore.layer, SessionStore.layer, InboxStore.layer, RemoteStore.layer)),
    Layer.provideMerge(Database.layer),
    Layer.provide(Projectors.layer),
    Layer.provide(Config.testLayer()),
    Layer.provide(HarnessStates.layer),
    Layer.provideMerge(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provide(harnessesLayer()),
    Layer.provide(testIdentityLayer),
    Layer.provideMerge(memorySqlite),
  )

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

const needs = (id: Session.Id, status?: "error") =>
  Effect.flatMap(SessionStore.Service, (sessions) =>
    Effect.map(sessions.getSession(id), (row) => (row === undefined ? undefined : needsOf(row, status))),
  )

const finish = (id: Session.Id, at: number, reply: string, own = false, status: "completed" | "failed" = "completed") =>
  Effect.flatMap(SessionStore.Service, (sessions) =>
    sessions.endObserved(id, {
      harness: "pi",
      at,
      status,
      reply,
      failure: undefined,
      limited: false,
      conversation: undefined,
      needsReady: false,
      own,
    }),
  )

const typed = (id: Session.Id, at: number) =>
  Effect.flatMap(SessionStore.Service, (sessions) => sessions.startObserved(id, "go on", at))

const setup = Effect.gen(function* () {
  const sessions = yield* SessionStore.Service
  const project = yield* projectOf("/r")
  yield* sessions.insertSession(session(LEAD), project)
  yield* sessions.insertSession(session(HELPER), project, { parentSessionId: LEAD })

  return { sessions, project, attention: yield* AttentionStore.Service, inbox: yield* InboxStore.Service }
})

const replays = Effect.gen(function* () {
  assert.isUndefined(yield* equalToReplay(yield* SqlClient.SqlClient).pipe(Effect.provide(replaying())))
})

describe("what the terminal of a session says", () => {
  it.effect(
    "idle after a failed turn reads error until the next turn, for a harness that reports no error itself",
    () =>
      Effect.gen(function* () {
        const { sessions } = yield* setup

        const says = (idleAfterFailure: boolean) =>
          Effect.map(sessions.getSession(LEAD), (row) =>
            SessionLive.afterTurn({ ...PI, idleAfterFailure }, row!, "idle"),
          )

        yield* typed(LEAD, 10)
        yield* finish(LEAD, 20, "", false, "failed")
        assert.strictEqual(yield* says(true), "error")
        assert.strictEqual(yield* says(false), "idle")
        yield* sessions.markSeen(LEAD)
        assert.strictEqual(yield* says(true), "error")

        yield* typed(LEAD, 30)
        assert.strictEqual(yield* says(true), "idle")
        yield* finish(LEAD, 40, "Done")
        assert.strictEqual(yield* says(true), "idle")
      }).pipe(Effect.provide(memory())),
  )
})

describe("what a session needs from the user", () => {
  it.effect("a finished session needs a look until the user looks at it or writes to it", () =>
    Effect.gen(function* () {
      const { sessions, inbox } = yield* setup

      yield* typed(LEAD, 10)
      assert.isNull(yield* needs(LEAD))
      yield* finish(LEAD, 20, "Done")
      assert.strictEqual(yield* needs(LEAD), "look")

      yield* sessions.markSeen(LEAD)
      assert.isNull(yield* needs(LEAD))

      yield* typed(LEAD, 30)
      yield* finish(LEAD, 40, "Done again")
      assert.strictEqual(yield* needs(LEAD), "look")
      yield* inbox.sendOnce(LEAD, "thanks")
      assert.isNull(yield* needs(LEAD))
      yield* replays
    }).pipe(Effect.provide(memory())),
  )

  it.effect("an execution that ends without a word leaves the session as it was", () =>
    Effect.gen(function* () {
      yield* setup
      yield* typed(LEAD, 10)
      yield* finish(LEAD, 20, "")
      assert.isNull(yield* needs(LEAD))
      yield* replays
    }).pipe(Effect.provide(memory())),
  )

  it.effect("a subagent's result is its starter's to read, unless the user wrote to the subagent", () =>
    Effect.gen(function* () {
      const { sessions, inbox } = yield* setup
      const task = (yield* inbox.sendOnce(HELPER, "look into it", lead))?.row
      assert.isDefined(task)
      const execution = (yield* sessions.startExecution(HELPER, 10)).execution
      yield* sessions.acceptExecution(HELPER, execution)
      yield* inbox.setInboxStatus(HELPER, [task!.id], "delivered", "pending", execution)
      yield* finish(HELPER, 20, "Found it")
      assert.isNull(yield* needs(HELPER))

      yield* typed(HELPER, 30)
      yield* finish(HELPER, 40, "Here is more")
      assert.strictEqual(yield* needs(HELPER), "look")
      yield* replays
    }).pipe(Effect.provide(memory())),
  )

  it.effect(
    "a turn an agent starts by itself does not count as seen, and one of a subagent is its starter's to read",
    () =>
      Effect.gen(function* () {
        const { sessions } = yield* setup
        yield* typed(LEAD, 10)
        yield* finish(LEAD, 20, "waiting for the helper")
        yield* sessions.startOwnTurn(LEAD, 30)
        yield* finish(LEAD, 35, "", true)
        assert.strictEqual(yield* needs(LEAD), "look")
        yield* sessions.markSeen(LEAD)
        yield* sessions.startOwnTurn(LEAD, 40)
        yield* finish(LEAD, 45, "the last word", true)
        assert.strictEqual(yield* needs(LEAD), "look")

        yield* sessions.startOwnTurn(HELPER, 50)
        yield* finish(HELPER, 60, "the last word", true)
        assert.isNull(yield* needs(HELPER))

        yield* typed(HELPER, 70)
        yield* finish(HELPER, 80, "for you")
        yield* sessions.startOwnTurn(HELPER, 90)
        yield* finish(HELPER, 100, "more", true)
        assert.strictEqual(yield* needs(HELPER), "look")
        yield* replays
      }).pipe(Effect.provide(memory())),
  )

  it.effect("an open attention item needs an answer, until it is resolved", () =>
    Effect.gen(function* () {
      const { project, attention } = yield* setup
      const { attentionId } = yield* attention.open(project, LEAD, { summary: "pick a name" }, lead)
      assert.strictEqual(yield* needs(LEAD), "answer")
      assert.strictEqual(yield* needs(LEAD, "error"), "answer")
      yield* attention.resolve(project, { attentionId }, { type: "user" })
      assert.isNull(yield* needs(LEAD))
      yield* replays
    }).pipe(Effect.provide(memory())),
  )

  it.effect("looking at the finished agent in its terminal counts as seen", () =>
    Effect.gen(function* () {
      const { sessions } = yield* setup
      yield* typed(LEAD, 10)
      yield* finish(LEAD, 20, "Done")
      yield* sessions.setStatus(LEAD, "done")
      assert.strictEqual(yield* needs(LEAD), "look")
      yield* sessions.setStatus(LEAD, "idle")
      assert.isNull(yield* needs(LEAD))
      yield* replays
    }).pipe(Effect.provide(memory())),
  )
})
