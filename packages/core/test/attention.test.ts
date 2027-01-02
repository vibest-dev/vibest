import { assert, describe, it } from "@effect/vitest"
import { AttentionStore } from "@vibest/core/attention/store"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { Config } from "@vibest/core/config"
import { Database } from "@vibest/core/database/database"
import { session, testIdentity, testIdentityLayer } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { harnessesLayer } from "@vibest/core/fakes/harnesses"
import { memorySqlite } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { IssueStore } from "@vibest/core/issue/store"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { RemoteStore } from "@vibest/core/remote/store"
import { HarnessStates } from "@vibest/core/session/harness-state"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { Session } from "@vibest/schema/session"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

const LEAD = Session.Id.make("ses_ffffffffffff0aaaaaaaaaaaaa")
const ASKER = Session.Id.make("ses_ffffffffffff0bbbbbbbbbbbbb")
const BUILDER = Session.Id.make("ses_ffffffffffff0ccccccccccccc")
const LEAVER = Session.Id.make("ses_ffffffffffff0ddddddddddddd")
const ORPHAN = Session.Id.make("ses_ffffffffffff0eeeeeeeeeeeee")
const agent = (id: Session.Id) => ({ type: "session", environmentId: testIdentity.id, sessionId: id }) as const

const memory = () =>
  Layer.mergeAll(IssueStore.layer, AttentionStore.layer).pipe(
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

const told = (id: Session.Id) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const rows = yield* sql<{
      text: string
    }>`SELECT text FROM inbox WHERE recipient_session_id = ${id} AND sender_type = 'vibest'`

    return rows.map((row) => row.text)
  })

describe("AttentionStore", () => {
  it.effect(
    "every open is its own item; an archive resolves its session's items, untold, and the user dismisses the rest at once; an orphan's notice opens one",
    () =>
      Effect.gen(function* () {
        const attention = yield* AttentionStore.Service
        const issues = yield* IssueStore.Service
        const sessions = yield* SessionStore.Service
        const inbox = yield* InboxStore.Service
        const project = yield* projectOf("/r")

        for (const id of [LEAD, ASKER, LEAVER])
          yield* sessions.insertSession(session(id), project, id === LEAD ? {} : { parentSessionId: LEAD })

        const issue = yield* issues.create(project, { title: "ship" }, { type: "user" })
        const first = yield* attention.open(project, ASKER, { summary: "pick a name" }, agent(ASKER))

        const again = yield* attention.open(
          project,
          ASKER,
          { summary: "pick a name: a or b", issueId: "I-1" },
          agent(ASKER),
        )

        assert.notStrictEqual(again.attentionId, first.attentionId)
        assert.deepStrictEqual([again.summary, again.issueId], ["pick a name: a or b", issue.issueId])
        assert.isNull((yield* attention.get(project, first.attentionId)).resolvedAt)
        assert.strictEqual(
          (yield* Effect.flip(attention.open(project, ASKER, { summary: " " }, agent(ASKER))))._tag,
          "InvalidAttention",
        )
        assert.strictEqual(
          (yield* Effect.flip(attention.open(project, ASKER, { summary: "x", issueId: "I-9" }, agent(ASKER))))._tag,
          "InvalidAttention",
        )

        const leaving = yield* attention.open(project, LEAVER, { summary: "approve the merge" }, agent(LEAVER))
        const mine = yield* attention.open(project, undefined, { summary: "a note for me" }, { type: "user" })

        assert.deepStrictEqual(
          (yield* attention.list(project, false)).map((item) => item.attentionId),
          [mine.attentionId, leaving.attentionId, again.attentionId, first.attentionId],
        )

        yield* sessions.archive(LEAVER)
        assert.isNotNull((yield* attention.get(project, leaving.attentionId)).resolvedAt)
        assert.deepStrictEqual(yield* told(LEAVER), [])

        assert.strictEqual(
          (yield* Effect.flip(attention.resolve(project, {}, { type: "user" })))._tag,
          "InvalidAttention",
        )
        assert.deepStrictEqual(
          (yield* attention.resolve(project, { all: true }, { type: "user" })).map((item) => item.attentionId),
          [first.attentionId, again.attentionId, mine.attentionId],
        )
        assert.deepStrictEqual(yield* attention.list(project, false), [])
        assert.strictEqual((yield* attention.list(project, true)).length, 4)

        yield* sessions.insertSession(session(ORPHAN), project, { parentSessionId: LEAD })
        yield* sessions.archive(LEAD)
        yield* inbox.insertInbox({ sessionId: ORPHAN, text: "ORPHAN hit its usage limit" })

        const [orphaned] = yield* attention.list(project, false)

        assert.deepStrictEqual([orphaned?.sessionId, orphaned?.summary], [ORPHAN, "ORPHAN hit its usage limit"])
        assert.isUndefined(yield* equalToReplay(yield* SqlClient.SqlClient).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(memory())),
  )

  it.effect("a plain message of the user leaves every item of the session open, with and without a ui", () =>
    Effect.gen(function* () {
      const attention = yield* AttentionStore.Service
      const sessions = yield* SessionStore.Service
      const inbox = yield* InboxStore.Service
      const project = yield* projectOf("/r")
      yield* sessions.insertSession(session(ASKER), project)
      const name = yield* attention.open(project, ASKER, { summary: "which name?" }, agent(ASKER))

      const merge = yield* attention.open(
        project,
        ASKER,
        { summary: "merge?", ui: { type: "a2ui", source: 'root = Text("merge?")' } },
        agent(ASKER),
      )

      yield* inbox.sendOnce(ASKER, "yes")

      assert.deepStrictEqual(yield* attention.list(project, false), [merge, name])
    }).pipe(Effect.provide(memory())),
  )

  it.effect("an issue that becomes done or canceled leaves its item open and tells the session nothing", () =>
    Effect.gen(function* () {
      const attention = yield* AttentionStore.Service
      const issues = yield* IssueStore.Service
      const sessions = yield* SessionStore.Service
      const project = yield* projectOf("/r")

      for (const id of [LEAD, BUILDER])
        yield* sessions.insertSession(session(id), project, id === LEAD ? {} : { parentSessionId: LEAD })

      for (const status of ["done", "canceled"] as const) {
        const { issueId } = yield* issues.create(project, { title: "ship" }, { type: "user" })
        const item = yield* attention.open(project, BUILDER, { summary: "review the plan", issueId }, agent(BUILDER))

        yield* issues.update(project, issueId, { status }, agent(LEAD))

        assert.deepStrictEqual(yield* attention.get(project, item.attentionId), item)
      }

      assert.deepStrictEqual(yield* told(BUILDER), [])
    }).pipe(Effect.provide(memory())),
  )

  it.effect("an answer resolves only its own item and names it on the message's first line", () =>
    Effect.gen(function* () {
      const attention = yield* AttentionStore.Service
      const sessions = yield* SessionStore.Service
      const inbox = yield* InboxStore.Service
      const project = yield* projectOf("/r")
      yield* sessions.insertSession(session(ASKER), project)
      const name = yield* attention.open(project, ASKER, { summary: "which name:\na or b?" }, agent(ASKER))
      const merge = yield* attention.open(project, ASKER, { summary: "merge?" }, agent(ASKER))

      yield* inbox.sendOnce(ASKER, "b", { type: "user" }, undefined, undefined, name)

      assert.deepStrictEqual(yield* attention.list(project, false), [merge])
      assert.isNotNull((yield* attention.get(project, name.attentionId)).resolvedAt)
      assert.deepStrictEqual(
        (yield* inbox.pendingInbox(ASKER)).map((row) => row.text),
        [`Re: ${name.attentionId} "which name: a or b?"\nb`],
      )

      yield* inbox.sendOnce(ASKER, "from an agent", agent(ASKER))
      yield* inbox.sendOnce(ASKER, "typed by the person", { type: "user" }, "sent-1")
      yield* inbox.sendOnce(ASKER, "sent without a request id")
      const ids = (yield* inbox.pendingInbox(ASKER)).map((row) => row.id)

      assert.deepStrictEqual([...(yield* inbox.writtenIds(ASKER, ids))], [ids.at(-2)])

      yield* sessions.insertSession(session(BUILDER), project)

      for (const n of ids) yield* inbox.sendOnce(BUILDER, `from an agent ${n}`, agent(ASKER), `agent-${n}`)
      assert.deepStrictEqual([...(yield* inbox.writtenIds(BUILDER, ids))], [])

      const answered = (yield* inbox.pendingInbox(ASKER)).find((row) => row.text.startsWith("Re: "))!
      yield* inbox.sendOnce(ASKER, answered.text, { type: "user" }, "sent-2")
      const same = (yield* inbox.pendingInbox(ASKER)).filter((row) => row.text === answered.text)

      assert.deepStrictEqual(
        [
          ...(yield* inbox.writtenIds(
            ASKER,
            same.map((row) => row.id),
          )),
        ],
        [same.at(-1)!.id],
      )
    }).pipe(Effect.provide(memory())),
  )

  it.effect(
    "an agent withdraws its own item, untold; another's item it dismisses, and the dismissal tells that session who ended it",
    () =>
      Effect.gen(function* () {
        const attention = yield* AttentionStore.Service
        const sessions = yield* SessionStore.Service
        const project = yield* projectOf("/r")

        for (const id of [LEAD, ASKER, BUILDER])
          yield* sessions.insertSession(session(id), project, id === LEAD ? {} : { parentSessionId: LEAD })

        const mine = yield* attention.open(project, ASKER, { summary: "a or b?" }, agent(ASKER))
        const theirs = yield* attention.open(project, BUILDER, { summary: "merge?" }, agent(BUILDER))

        yield* attention.resolve(project, { attentionId: mine.attentionId }, agent(ASKER))

        assert.isNotNull((yield* attention.get(project, mine.attentionId)).resolvedAt)
        assert.deepStrictEqual(
          (yield* attention.resolve(project, { attentionId: theirs.attentionId }, agent(ASKER))).map(
            (item) => item.resolvedAt !== null,
          ),
          [true],
        )

        assert.deepStrictEqual(yield* told(ASKER), [])
        assert.match(
          (yield* told(BUILDER)).join(),
          new RegExp(
            `Session ${ASKER} dismissed your attention item ${theirs.attentionId} \\("merge\\?"\\) without an answer`,
          ),
        )
      }).pipe(Effect.provide(memory())),
  )

  it.effect("a notice with no living creator keeps the open question it lands on", () =>
    Effect.gen(function* () {
      const attention = yield* AttentionStore.Service
      const sessions = yield* SessionStore.Service
      const inbox = yield* InboxStore.Service
      const project = yield* projectOf("/r")
      yield* sessions.insertSession(session(LEAD), project)
      yield* sessions.insertSession(session(ORPHAN), project, { parentSessionId: LEAD })
      const asked = yield* attention.open(project, ORPHAN, { summary: "which DB: pg or sqlite?" }, agent(ORPHAN))
      yield* sessions.archive(LEAD)

      yield* inbox.insertInbox({ sessionId: ORPHAN, text: "ORPHAN hit its usage limit" })
      yield* inbox.insertInbox({ sessionId: ORPHAN, text: "ORPHAN hit its usage limit" })

      assert.strictEqual(
        (yield* attention.get(project, asked.attentionId)).summary,
        "which DB: pg or sqlite?\n\nORPHAN hit its usage limit",
      )
    }).pipe(Effect.provide(memory())),
  )
})
