import { assert, describe, it } from "@effect/vitest"
import { AttentionStore } from "@vibest/core/attention/store"
import { Bus, equalToReplay } from "@vibest/core/bus"
import { Database } from "@vibest/core/database/database"
import { InboxStore } from "@vibest/core/inbox/store"
import { IssueStore } from "@vibest/core/issue/store"
import { ProjectStore } from "@vibest/core/project/store"
import { Projectors } from "@vibest/core/reactor"
import { RemoteStore } from "@vibest/core/remote/store"
import { SessionLive } from "@vibest/core/session/live"
import { SessionStore } from "@vibest/core/session/store"
import { memorySqlite } from "@vibest/testkit/bun"
import { session } from "@vibest/testkit/unit-helpers"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

import { projectOf } from "../../core/fakes/directory.ts"

const LEAD = "ses_ffffffffffff0aaaaaaaaaaaaa"
const ASKER = "ses_ffffffffffff0bbbbbbbbbbbbb"
const BUILDER = "ses_ffffffffffff0ccccccccccccc"
const LEAVER = "ses_ffffffffffff0ddddddddddddd"
const ORPHAN = "ses_ffffffffffff0eeeeeeeeeeeee"
const agent = (id: string) => ({ type: "session", sessionId: id }) as const

const memory = () =>
  Layer.mergeAll(IssueStore.layer, AttentionStore.layer).pipe(
    Layer.provideMerge(Layer.mergeAll(ProjectStore.layer, SessionStore.layer, InboxStore.layer, RemoteStore.layer)),
    Layer.provideMerge(Database.layer),
    Layer.provide(Projectors.layer),
    Layer.provideMerge(Bus.layer),
    Layer.provide(SessionLive.layer),
    Layer.provideMerge(memorySqlite),
  )

const replaying = () => Layer.fresh(Projectors.replay.pipe(Layer.provideMerge(memorySqlite)))

describe("AttentionStore", () => {
  it.effect(
    "one open item per session, updated in place; a user send, a closed issue and an archive resolve it; an orphan's notice opens one",
    () =>
      Effect.gen(function* () {
        const attention = yield* AttentionStore.Service
        const issues = yield* IssueStore.Service
        const sessions = yield* SessionStore.Service
        const inbox = yield* InboxStore.Service
        const project = yield* projectOf("/r")

        for (const id of [LEAD, ASKER, BUILDER, LEAVER])
          yield* sessions.insertSession(session(id), project, id === LEAD ? {} : { parentSessionId: LEAD })

        const issue = yield* issues.create(project, { title: "ship" }, { type: "user" })
        const first = yield* attention.open(project, ASKER, { summary: "pick a name" }, agent(ASKER))

        const again = yield* attention.open(
          project,
          ASKER,
          { summary: "pick a name: a or b", issueId: "I-1" },
          agent(ASKER),
        )

        assert.strictEqual(again.attentionId, first.attentionId)
        assert.deepStrictEqual([again.summary, again.issueId], ["pick a name: a or b", issue.issueId])
        assert.strictEqual(
          (yield* Effect.flip(attention.open(project, ASKER, { summary: " " }, agent(ASKER))))._tag,
          "InvalidAttention",
        )
        assert.strictEqual(
          (yield* Effect.flip(attention.open(project, ASKER, { summary: "x", issueId: "I-9" }, agent(ASKER))))._tag,
          "InvalidAttention",
        )

        yield* inbox.insertSend(ASKER, "call it b")
        assert.isNotNull((yield* attention.get(project, first.attentionId)).resolvedAt)

        const blocked = yield* attention.open(
          project,
          BUILDER,
          { summary: "review the plan", issueId: "1" },
          agent(BUILDER),
        )

        const leaving = yield* attention.open(project, LEAVER, { summary: "approve the merge" }, agent(LEAVER))
        const mine = yield* attention.open(project, undefined, { summary: "a note for me" }, { type: "user" })

        assert.deepStrictEqual(
          (yield* attention.list(project, false)).map((item) => item.attentionId),
          [mine.attentionId, leaving.attentionId, blocked.attentionId],
        )

        yield* issues.update(project, "I-1", { status: "done" }, agent(LEAD))
        assert.isNotNull((yield* attention.get(project, blocked.attentionId)).resolvedAt)

        yield* sessions.archive(LEAVER)
        assert.isNotNull((yield* attention.get(project, leaving.attentionId)).resolvedAt)

        assert.strictEqual(
          (yield* Effect.flip(attention.resolve(project, {}, { type: "user" })))._tag,
          "InvalidAttention",
        )
        assert.deepStrictEqual(
          (yield* attention.resolve(project, { all: true }, { type: "user" })).map((item) => item.attentionId),
          [mine.attentionId],
        )
        assert.deepStrictEqual(yield* attention.list(project, false), [])
        assert.strictEqual((yield* attention.list(project, true)).length, 4)

        yield* sessions.insertSession(session(ORPHAN), project, { parentSessionId: LEAD })
        yield* sessions.archive(LEAD)
        yield* inbox.insertInbox({ sessionId: ORPHAN, message: "ORPHAN hit its usage limit" })

        const [orphaned] = yield* attention.list(project, false)

        assert.deepStrictEqual([orphaned?.sessionId, orphaned?.summary], [ORPHAN, "ORPHAN hit its usage limit"])
        assert.isUndefined(yield* equalToReplay(yield* SqlClient.SqlClient).pipe(Effect.provide(replaying())))
      }).pipe(Effect.provide(memory())),
  )

  it.effect("the user typing into a session's terminal answers its open item", () =>
    Effect.gen(function* () {
      const attention = yield* AttentionStore.Service
      const sessions = yield* SessionStore.Service
      const project = yield* projectOf("/r")
      yield* sessions.insertSession(session(LEAD), project)
      yield* sessions.insertSession(session(ASKER), project, { parentSessionId: LEAD })
      const asked = yield* attention.open(project, ASKER, { summary: "approve the plan?" }, agent(ASKER))

      yield* sessions.startObserved(ASKER, "yes, approved", 1)

      assert.isNotNull((yield* attention.get(project, asked.attentionId)).resolvedAt)
      assert.isUndefined(yield* equalToReplay(yield* SqlClient.SqlClient).pipe(Effect.provide(replaying())))
    }).pipe(Effect.provide(memory())),
  )

  it.effect("a delivered message the harness reports as typed leaves the open item alone", () =>
    Effect.gen(function* () {
      const attention = yield* AttentionStore.Service
      const sessions = yield* SessionStore.Service
      const project = yield* projectOf("/r")
      yield* sessions.insertSession(session(LEAD), project)
      yield* sessions.insertSession(session(ASKER), project, { parentSessionId: LEAD })
      const asked = yield* attention.open(project, ASKER, { summary: "approve the plan?" }, agent(ASKER))

      yield* sessions.startExecution(ASKER, 1)
      yield* sessions.startObserved(ASKER, "a message from another agent", 2)

      assert.isNull((yield* attention.get(project, asked.attentionId)).resolvedAt)
    }).pipe(Effect.provide(memory())),
  )

  it.effect("an agent withdraws only its own item; another's item and --all are the user's", () =>
    Effect.gen(function* () {
      const attention = yield* AttentionStore.Service
      const sessions = yield* SessionStore.Service
      const project = yield* projectOf("/r")

      for (const id of [LEAD, ASKER, BUILDER])
        yield* sessions.insertSession(session(id), project, id === LEAD ? {} : { parentSessionId: LEAD })

      const mine = yield* attention.open(project, ASKER, { summary: "a or b?" }, agent(ASKER))
      const theirs = yield* attention.open(project, BUILDER, { summary: "merge?" }, agent(BUILDER))

      const refused = (input: { readonly attentionId?: string; readonly all?: boolean }) =>
        Effect.flip(attention.resolve(project, input, agent(ASKER))).pipe(Effect.map((e) => e.message))

      assert.strictEqual(yield* refused({ all: true }), "--all is only for the user; pass your attention id")
      assert.strictEqual(yield* refused({}), "pass your attention id")
      assert.strictEqual(
        yield* refused({ attentionId: theirs.attentionId }),
        `${theirs.attentionId} belongs to another session`,
      )
      assert.isNull((yield* attention.get(project, theirs.attentionId)).resolvedAt)

      yield* attention.resolve(project, { attentionId: mine.attentionId }, agent(ASKER))

      assert.isNotNull((yield* attention.get(project, mine.attentionId)).resolvedAt)
      assert.deepStrictEqual(
        (yield* attention.resolve(project, { attentionId: theirs.attentionId }, { type: "user" })).map(
          (item) => item.resolvedAt !== null,
        ),
        [true],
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

      yield* inbox.insertInbox({ sessionId: ORPHAN, message: "ORPHAN hit its usage limit" })
      yield* inbox.insertInbox({ sessionId: ORPHAN, message: "ORPHAN hit its usage limit" })

      assert.strictEqual(
        (yield* attention.get(project, asked.attentionId)).summary,
        "which DB: pg or sqlite?\n\nORPHAN hit its usage limit",
      )
    }).pipe(Effect.provide(memory())),
  )
})
