import { assert, describe, it } from "@effect/vitest"
import { Bus } from "@vibest/core/bus"
import { executionStateOf } from "@vibest/core/database/rows"
import { databaseWithBusAndSql, session, place } from "@vibest/core/fakes/db"
import { projectOf } from "@vibest/core/fakes/directory"
import { EXECUTIONS } from "@vibest/core/fakes/observe"
import { memorySqlOnly } from "@vibest/core/fakes/sqlite"
import { InboxStore } from "@vibest/core/inbox/store"
import { ProjectStore } from "@vibest/core/project/store"
import { RemoteStore } from "@vibest/core/remote/store"
import { noticeEnvelope } from "@vibest/core/session/replies"
import { SessionStore } from "@vibest/core/session/store"
import { Environment } from "@vibest/schema/environment"
import { Session } from "@vibest/schema/session"
import { SessionEvent } from "@vibest/schema/session-event"
import { Effect, Exit } from "effect"
import { SqlClient } from "effect/sql"

const ENTRY = { agent: "coordinator" } as const

const stores = Effect.all({
  project: ProjectStore.Service,
  session: SessionStore.Service,
  inbox: InboxStore.Service,
  remote: RemoteStore.Service,
})

const complete = (
  db: {
    readonly project: ProjectStore.Interface
    readonly session: SessionStore.Interface
    readonly inbox: InboxStore.Interface
    readonly remote: RemoteStore.Interface
  },
  id: string,
) =>
  Effect.gen(function* () {
    const open = yield* db.session.openExecution(id)

    if (open !== undefined) yield* db.session.closeExecution(id, open, "completed")
  })

describe("Db", () => {
  it.effect(
    "each start without a target is a new root session and ends what ran in that terminal; a target reopens it; a harness switch clears the conversation; a conversation report names an existing session",
    () =>
      Effect.gen(function* () {
        const db = yield* stores

        const reopen = (id: Session.Id) => ({ ...ENTRY, targetSessionId: id })

        const startTurn = (id: Session.Id) =>
          Effect.gen(function* () {
            const { execution } = yield* db.session.startExecution(id, 1)
            yield* db.session.acceptExecution(id, execution)
          })

        const first = yield* db.session.startRoot(yield* projectOf("r"), "pi", place, ENTRY)
        assert.isNull(first.harnessSessionId)
        yield* db.session.noteConversation(first.sessionId, "s1")
        assert.isNull(
          (yield* db.session.startRoot(yield* projectOf("r"), "pi", place, reopen(first.sessionId))).harnessSessionId,
        )
        yield* db.session.noteConversation(first.sessionId, "s1")
        yield* startTurn(first.sessionId)
        const again = yield* db.session.startRoot(yield* projectOf("r"), "pi", place, reopen(first.sessionId))
        assert.strictEqual(again.sessionId, first.sessionId)
        assert.strictEqual(again.harnessSessionId, "s1")
        yield* db.session.noteConversation(Session.Id.make("ses_0e0e00000e0eNoteConv000001"), "x")
        assert.strictEqual(
          (yield* db.session.startRoot(yield* projectOf("r"), "pi", place, reopen(first.sessionId))).harnessSessionId,
          "s1",
        )
        const renewed = yield* db.session.startRoot(yield* projectOf("r"), "pi", place, ENTRY)
        assert.notStrictEqual(renewed.sessionId, first.sessionId)
        assert.isNull(renewed.harnessSessionId)
        yield* db.session.noteConversation(renewed.sessionId, "s4")
        yield* startTurn(renewed.sessionId)
        assert.isNull(
          (yield* db.session.startRoot(yield* projectOf("r"), "claude", place, reopen(renewed.sessionId)))
            .harnessSessionId,
        )
        yield* db.session.noteConversation(renewed.sessionId, "c1")
        assert.strictEqual(
          (yield* db.session.startRoot(yield* projectOf("r"), "pi", place, reopen(renewed.sessionId))).sessionId,
          renewed.sessionId,
        )
        assert.isNull(
          (yield* db.session.startRoot(yield* projectOf("r"), "pi", place, reopen(renewed.sessionId))).harnessSessionId,
        )
        yield* db.session.noteConversation(renewed.sessionId, "s6")
        yield* db.session.noteConversation(renewed.sessionId, "s7")
        yield* startTurn(renewed.sessionId)
        assert.strictEqual(
          (yield* db.session.startRoot(yield* projectOf("r"), "pi", place, reopen(renewed.sessionId))).harnessSessionId,
          "s7",
        )
        const sql = yield* SqlClient.SqlClient

        const [old] = yield* sql<{
          endedAt: number | null
        }>`SELECT ended_at FROM session WHERE id = ${first.sessionId}`

        assert.isNull(old!.endedAt)

        const ends = yield* sql<{
          reason: string
        }>`SELECT end_reason AS reason FROM process WHERE session_id = ${first.sessionId} AND ended_at IS NOT NULL
          ORDER BY ended_at, id`

        assert.strictEqual(ends.at(-1)?.reason, "exited")
        assert.strictEqual((yield* db.session.lastOpenedRoot(yield* projectOf("r")))?.id, renewed.sessionId)
      }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  const memory = <A, E>(
    program: Effect.Effect<
      A,
      E,
      | Bus.Service
      | ProjectStore.Service
      | SessionStore.Service
      | InboxStore.Service
      | RemoteStore.Service
      | SqlClient.SqlClient
    >,
  ) => program.pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly)))

  it.effect(
    "an execution's input is the rows delivered while it is open, or its task; the next execution with none is empty",
    () =>
      memory(
        Effect.gen(function* () {
          const db = yield* stores

          const sql = yield* SqlClient.SqlClient

          const execution = (id: string) =>
            sql<{
              inboxId: number | null
              input: string
            }>`SELECT inbox_id, input FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${id} AND status = 'working'`

          yield* db.session.insertSession(session("ses_aaaaaaaaaaaa0000000000000A"), yield* projectOf("r"), {
            cwd: "/w",
            task: "do it",
          })
          yield* db.session.startExecution("ses_aaaaaaaaaaaa0000000000000A", 5)
          assert.strictEqual(
            (yield* execution("ses_aaaaaaaaaaaa0000000000000A"))[0]!.inboxId,
            null,
            "opening the execution does not hand the task over; its handover does",
          )
          yield* db.inbox.linkTask("ses_aaaaaaaaaaaa0000000000000A")

          const [task] = yield* sql<{
            id: number
          }>`SELECT id FROM inbox WHERE recipient_session_id = 'ses_aaaaaaaaaaaa0000000000000A'`

          const [opened] = yield* execution("ses_aaaaaaaaaaaa0000000000000A")
          assert.strictEqual(opened!.inboxId, task!.id)
          assert.strictEqual(opened!.input, "do it")
          yield* complete(db, "ses_aaaaaaaaaaaa0000000000000A")
          yield* db.session.startExecution("ses_aaaaaaaaaaaa0000000000000A", 9)
          const [again] = yield* execution("ses_aaaaaaaaaaaa0000000000000A")
          assert.isNull(again!.inboxId)
          assert.strictEqual(again!.input, "")

          yield* db.session.insertSession(session("ses_bbbbbbbbbbbb0000000000000B"), yield* projectOf("r"))
          const sent = (yield* db.inbox.sendOnce("ses_bbbbbbbbbbbb0000000000000B", "ping"))?.row
          yield* db.session.startExecution("ses_bbbbbbbbbbbb0000000000000B", 3)
          yield* db.inbox.setInboxStatus("ses_bbbbbbbbbbbb0000000000000B", [sent!.id], "delivered")
          const [sendExecution] = yield* execution("ses_bbbbbbbbbbbb0000000000000B")
          assert.strictEqual(sendExecution!.inboxId, sent!.id)
          assert.strictEqual(sendExecution!.input, "ping")

          yield* db.session.insertSession(session("ses_cccccccccccc0000000000000C"), yield* projectOf("r"))
          const first = (yield* db.inbox.sendOnce("ses_cccccccccccc0000000000000C", "add a test"))?.row
          const second = (yield* db.inbox.sendOnce("ses_cccccccccccc0000000000000C", "also update the readme"))?.row
          yield* db.session.startExecution("ses_cccccccccccc0000000000000C", 4)
          yield* db.inbox.setInboxStatus("ses_cccccccccccc0000000000000C", [first!.id, second!.id], "delivered")
          const [merged] = yield* execution("ses_cccccccccccc0000000000000C")
          assert.strictEqual(merged!.inboxId, second!.id)
          assert.strictEqual(merged!.input, "add a test\n\nalso update the readme")
          yield* complete(db, "ses_cccccccccccc0000000000000C")
          const third = (yield* db.inbox.sendOnce("ses_cccccccccccc0000000000000C", "and the docs"))?.row
          yield* db.session.startExecution("ses_cccccccccccc0000000000000C", 6)
          yield* db.inbox.setInboxStatus("ses_cccccccccccc0000000000000C", [third!.id], "delivered")
          const [next] = yield* execution("ses_cccccccccccc0000000000000C")
          assert.strictEqual(next!.inboxId, third!.id)
          assert.strictEqual(next!.input, "and the docs")
        }),
      ),
  )

  it.effect(
    "a send counts in the execution its sender had open, also in the millisecond one ends and the next starts",
    () =>
      memory(
        Effect.gen(function* () {
          const db = yield* stores

          const [parent, child] = ["ses_aaaaaaaaaaaa0000000000000A", "ses_bbbbbbbbbbbb0000000000000B"]
          yield* db.session.insertSession(session(parent), yield* projectOf("r"))
          yield* db.session.insertSession(session(child), yield* projectOf("r"))
          const first = (yield* db.session.startExecution(child, 2)).execution
          yield* complete(db, child)
          const second = (yield* db.session.startExecution(child, 2)).execution
          yield* db.inbox.sendOnce(parent, "done", {
            type: "session",
            environmentId: db.session.environmentId,
            sessionId: Session.Id.make(child),
          })
          yield* complete(db, child)
          yield* db.inbox.sendOnce(parent, "between executions", {
            type: "session",
            environmentId: db.session.environmentId,
            sessionId: Session.Id.make(child),
          })

          assert.deepStrictEqual([yield* db.inbox.sentIn(child, first), yield* db.inbox.sentIn(child, second)], [0, 1])
        }),
      ),
  )

  it.effect(
    "a request queues once per sender, whatever the recipient; the same request from another sender queues",
    () =>
      memory(
        Effect.gen(function* () {
          const db = yield* stores

          const sql = yield* SqlClient.SqlClient
          const [x, y] = ["ses_aaaaaaaaaaaa0000000000000A", "ses_bbbbbbbbbbbb0000000000000B"]
          yield* db.session.insertSession(session(x), yield* projectOf("r"))
          yield* db.session.insertSession(session(y), yield* projectOf("r"))
          const first = (yield* db.inbox.sendOnce(x, "remind", { type: "plugin", plugin: "p" }, "r1"))!
          assert.deepStrictEqual(yield* db.inbox.sendOnce(y, "remind", { type: "plugin", plugin: "p" }, "r1"), {
            ...first,
            queued: false,
          })
          assert.isDefined(yield* db.inbox.sendOnce(y, "remind", { type: "plugin", plugin: "other" }, "r1"))
          assert.isDefined(yield* db.inbox.sendOnce(y, "typed", { type: "user" }, "r1"))
          assert.isTrue(yield* db.inbox.queuedFrom({ type: "user" }, "r1"))
          assert.deepStrictEqual(
            yield* sql<{
              session: string
              senderType: string
              senderPlugin: string | null
            }>`SELECT recipient_session_id AS session,sender_type,sender_plugin FROM inbox ORDER BY recipient_session_id, id`,
            [
              { session: x, senderType: "plugin", senderPlugin: "p" },
              { session: y, senderType: "plugin", senderPlugin: "other" },
              { session: y, senderType: "user", senderPlugin: null },
            ],
          )
        }),
      ),
  )

  it.effect("startObserved keeps an execution that is already open and does not record the typed text", () =>
    memory(
      Effect.gen(function* () {
        const db = yield* stores

        const sql = yield* SqlClient.SqlClient
        yield* db.session.insertSession(session("ses_aaaaaaaaaaaa0000000000000A"), yield* projectOf("r"))
        yield* db.session.startObserved("ses_aaaaaaaaaaaa0000000000000A", "kept", 1)
        yield* db.session.startObserved("ses_aaaaaaaaaaaa0000000000000A", "dropped", 2)
        assert.deepStrictEqual(
          yield* sql<{
            input: string
          }>`SELECT input FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = 'ses_aaaaaaaaaaaa0000000000000A'`,
          [{ input: "kept\ndropped" }],
        )
      }),
    ),
  )

  it.effect(
    "an observed end that needs the ready report waits for it unless its reporter names the current process",
    () =>
      memory(
        Effect.gen(function* () {
          const db = yield* stores

          const id = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
          yield* db.session.insertSession(session(id), yield* projectOf("r"))
          yield* db.session.startObserved(id, "typed", 1)
          const execution = yield* db.session.openExecution(id)

          const end = {
            harness: "pi",
            at: 2,
            status: "completed" as const,
            reply: "done",
            failure: undefined,
            limited: false,
            conversation: undefined,
          }

          assert.isUndefined(yield* db.session.endObserved(id, { ...end, needsReady: true }))
          const current = (yield* db.session.getSession(id))!.process!.id
          assert.strictEqual(
            (yield* db.session.endObserved(id, { ...end, execution, needsReady: true }, current))?.status,
            "completed",
          )
        }),
      ),
  )

  it.effect("a rolled back patchLive ready leaves the integration unchanged", () =>
    memory(
      Effect.gen(function* () {
        const db = yield* stores

        const sql = yield* SqlClient.SqlClient
        const id = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
        yield* db.session.insertSession(session(id), yield* projectOf("r"))
        yield* sql`CREATE TRIGGER no_ready BEFORE UPDATE OF ready_at ON process BEGIN SELECT RAISE(ABORT, 'no ready'); END`

        const exit = yield* Effect.exit(
          db.session.patchLive(id, { ready: 5, integration: { version: "9.9.9", protocol: 1 } }),
        )

        assert.isTrue(Exit.isFailure(exit))
        assert.isNull((yield* db.session.getSession(id))?.process?.integration)
      }),
    ),
  )

  it.effect(
    "the task is the first inbox row; the open execution is the message row with no ended_at; status is memory only",
    () =>
      Effect.gen(function* () {
        const db = yield* stores

        const id = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
        const sql = yield* SqlClient.SqlClient
        yield* db.session.insertSession(session(id), yield* projectOf("r"), {
          cwd: "/w",
          task: "do it",
        })
        assert.deepStrictEqual(yield* sql`SELECT text, status FROM inbox WHERE recipient_session_id = ${id}`, [
          { text: "do it", status: "pending" },
        ])
        assert.deepStrictEqual(yield* db.inbox.pendingInbox(id), [])
        assert.strictEqual(executionStateOf((yield* db.session.getSession(id))!), "none")
        assert.isFalse(yield* db.session.executionTaken(id), "no open execution")
        yield* db.session.startExecution(id, 5)
        yield* db.session.setStatus(id, "working")
        assert.isFalse(yield* db.session.executionTaken(id), "task not handed over yet")
        assert.deepStrictEqual(yield* db.inbox.untakenTask(id), {
          id: (yield* sql<{
            id: number
          }>`SELECT id FROM inbox WHERE recipient_session_id = ${id}`)[0]!.id,
          text: "do it",
        })
        yield* db.inbox.linkTask(id)
        assert.isUndefined(yield* db.inbox.untakenTask(id))
        assert.isFalse(
          yield* db.session.executionTaken(id),
          "a task linked to the open execution is not yet proof the harness took it up",
        )
        const open = (yield* db.session.openExecution(id))!
        yield* db.session.acceptExecution(id, open)
        assert.isTrue(yield* db.session.executionTaken(id), "its acceptance is the stored proof it was taken up")
        assert.strictEqual(
          (yield* sql<{
            status: string
          }>`SELECT status FROM ${sql.literal(EXECUTIONS)} m WHERE session_id = ${id}`)[0]?.status,
          "working",
        )
        const working = (yield* db.session.getSession(id))!
        assert.strictEqual(working.status, "working")
        assert.strictEqual(executionStateOf(working), "open")
        assert.strictEqual(working.openExecution?.allocatedAt, 5)
        yield* db.session.closeExecution(id, open, "completed", { failure: { message: "late" } })
        assert.strictEqual(executionStateOf((yield* db.session.getSession(id))!), "completed")
        const ended = (yield* db.session.latestReply(id))!.executionId
        assert.isFalse(yield* db.session.closeExecution(id, ended, "interrupted"))
        assert.strictEqual(executionStateOf((yield* db.session.getSession(id))!), "completed")
        assert.notProperty((yield* sql`SELECT * FROM session WHERE id = ${id}`)[0], "status")
      }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect(
    "an execution-error notice goes to the nearest creator that has not ended; with none left it opens an attention item instead",
    () =>
      Effect.gen(function* () {
        const db = yield* stores

        const sql = yield* SqlClient.SqlClient
        const project = yield* projectOf("r")

        const grand = Session.Id.make("ses_ffffffffffff0ccccccccccccc")
        const parent = Session.Id.make("ses_ffffffffffff0bbbbbbbbbbbbb")
        const child = Session.Id.make("ses_ffffffffffff0aaaaaaaaaaaaa")

        yield* db.session.insertSession(session(grand), project)
        yield* db.session.insertSession(session(parent), project, { parentSessionId: grand })
        yield* db.session.insertSession(session(child), project, { parentSessionId: parent })

        const recipientOf = (summary: string) =>
          Effect.map(
            sql<{
              recipient: string
            }>`SELECT recipient_session_id AS recipient FROM inbox WHERE sender_type = 'vibest' AND instr(text, ${summary}) > 0`,
            (rows) => rows.map((row) => row.recipient),
          )

        const execution = (summary: string) =>
          Effect.gen(function* () {
            const { execution: open } = yield* db.session.startExecution(child, 1)
            yield* db.session.closeExecution(child, open, "failed", { failure: { message: summary } })
            yield* db.inbox.insertInbox({ sessionId: child, text: summary })
          })

        yield* execution("one")
        assert.deepStrictEqual(yield* recipientOf("one"), [parent])
        yield* db.session.archive(parent)
        yield* execution("two")
        assert.deepStrictEqual(yield* recipientOf("two"), [grand])
        yield* db.session.archive(grand)
        yield* execution("three")
        assert.deepStrictEqual(yield* recipientOf("three"), [])
        assert.deepStrictEqual(
          yield* sql`SELECT session_id AS session FROM attention WHERE resolved_at IS NULL AND instr(summary, 'three') > 0`,
          [{ session: child }],
        )
      }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect(
    "a remote item for an ended session goes to its nearest living creator, once; with none, nothing is written locally",
    () =>
      Effect.gen(function* () {
        const db = yield* stores

        const sql = yield* SqlClient.SqlClient
        const project = yield* projectOf("r")
        const ended = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
        const creator = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
        yield* db.session.insertSession(session(creator), project)
        yield* db.session.insertSession(session(ended), project, { parentSessionId: creator })
        yield* db.session.archive(ended)

        const remoteId = Environment.Id.make("11111111-1111-4111-8111-111111111111")
        yield* db.session.linkSessions([
          {
            from: { environmentId: db.session.environmentId, sessionId: ended },
            to: { environmentId: remoteId, sessionId: ended },
          },
        ])

        const item = (id: string) => ({
          id,
          environmentId: remoteId,
          recipient: ended,
          type: "notice" as const,
          sender: ended,
          environmentName: "mb",
          actor: { type: "session" as const, sessionId: ended, environmentId: remoteId },
          text: "done on mb",
        })

        const rows = () =>
          sql<{
            recipient: string
            status: string
          }>`SELECT recipient_session_id AS recipient, status FROM inbox WHERE sender_type = 'vibest'`

        assert.strictEqual(yield* db.remote.receiveRemoteItem(item("7c1e2d3f-4a5b-4c6d-9e7f-8a9b0c1d2e3f")), "queued")
        assert.strictEqual(
          yield* db.remote.receiveRemoteItem(item("7c1e2d3f-4a5b-4c6d-9e7f-8a9b0c1d2e3f")),
          "duplicate",
        )
        assert.deepStrictEqual(yield* rows(), [{ recipient: creator, status: "pending" }])
        yield* db.session.archive(creator)
        const disposed = "8c1e2d3f-4a5b-4c6d-9e7f-8a9b0c1d2e3f"
        assert.strictEqual(yield* db.remote.receiveRemoteItem(item(disposed)), "queued")
        assert.strictEqual(yield* db.remote.receiveRemoteItem(item(disposed)), "duplicate")
        assert.deepStrictEqual(
          yield* sql<{ status: string }>`SELECT status FROM inbox WHERE transfer_id = ${disposed}`,
          [{ status: "dropped" }],
        )
        yield* db.session.startRoot(project, "pi", place, ENTRY)
        assert.strictEqual(yield* db.remote.receiveRemoteItem(item(disposed)), "duplicate")
        assert.deepStrictEqual(
          yield* sql<{ status: string }>`SELECT status FROM inbox WHERE transfer_id = ${disposed}`,
          [{ status: "dropped" }],
        )
      }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )

  it.effect("sessionBriefs: the task is the session's task row; latest is its newest execution", () =>
    Effect.gen(function* () {
      const db = yield* stores

      const execution = (id: string, at: number, end?: { at: number; outcome: string; reply?: string }) =>
        Effect.gen(function* () {
          const [row] = yield* (yield* SqlClient.SqlClient)<{ id: number }>`SELECT coalesce(max(id), 0) + 1 AS id
            FROM execution WHERE session_id = ${id}`

          const executionId = row?.id ?? 1
          const bus = yield* Bus.Service
          yield* bus.publish(SessionEvent.ExecutionAllocated, { sessionId: id, executionId }, { at })

          if (end === undefined) return
          const reply = end.reply === undefined ? {} : { reply: end.reply }

          if (end.outcome === "completed") {
            yield* bus.publish(
              SessionEvent.ExecutionCompleted,
              { sessionId: id, executionId, ...reply },
              { at: end.at },
            )

            return
          }

          if (end.outcome === "failed") {
            yield* bus.publish(
              SessionEvent.ExecutionFailed,
              { sessionId: id, executionId, failure: { message: "failed" }, ...reply },
              { at: end.at },
            )

            return
          }

          if (end.outcome === "interrupted") {
            yield* bus.publish(
              SessionEvent.ExecutionInterrupted,
              { sessionId: id, executionId, ...reply },
              { at: end.at },
            )

            return
          }

          yield* bus.publish(
            SessionEvent.ExecutionUnresolved,
            { sessionId: id, executionId, observation: end.outcome as "lost" | "not_started", ...reply },
            { at: end.at },
          )
        })

      const parentBrief = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
      const childBrief = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
      yield* db.session.insertSession(session(parentBrief), yield* projectOf("r"))
      yield* db.session.insertSession(session(childBrief), yield* projectOf("r"), {
        cwd: "/w",
        task: "from parent",
        parentSessionId: parentBrief,
      })
      yield* db.inbox.sendOnce("ses_aaaaaaaaaaaa0000000000000A", "later send")
      yield* execution("ses_aaaaaaaaaaaa0000000000000A", 1, {
        at: 10,
        outcome: "completed",
        reply: "old summary",
      })
      yield* execution("ses_aaaaaaaaaaaa0000000000000A", 2, {
        at: 20,
        outcome: "failed",
        reply: "new line\nmore",
      })
      yield* db.session.insertSession(session("ses_dddddddddddd0000000000000D"), yield* projectOf("r"), {
        cwd: "/w",
        task: "do it",
      })
      yield* db.session.insertSession(session("ses_eeeeeeeeeeee0000000000000E"), yield* projectOf("r"))
      yield* db.session.startExecution("ses_eeeeeeeeeeee0000000000000E", 5)
      yield* db.session.insertSession(session("ses_ffffffffffff0000000000000F"), yield* projectOf("r"))
      yield* execution("ses_ffffffffffff0000000000000F", 3, {
        at: 7,
        outcome: "interrupted",
        reply: "fallback\nrest",
      })
      yield* db.session.insertSession(session("ses_1111111111110000000000001A"), yield* projectOf("r"))
      yield* execution("ses_1111111111110000000000001A", 4, { at: 8, outcome: "lost", reply: "hidden" })

      const briefs = yield* db.session.sessionBriefs([
        "ses_aaaaaaaaaaaa0000000000000A",
        "ses_dddddddddddd0000000000000D",
        "ses_eeeeeeeeeeee0000000000000E",
        "ses_ffffffffffff0000000000000F",
        "ses_1111111111110000000000001A",
        "ses_00000000000000000000000000",
      ])

      assert.deepStrictEqual(briefs.get("ses_aaaaaaaaaaaa0000000000000A"), { directory: "/w", task: "from parent" })
      assert.deepStrictEqual(briefs.get("ses_dddddddddddd0000000000000D"), { directory: "/w", task: "do it" })
      assert.deepStrictEqual(briefs.get("ses_eeeeeeeeeeee0000000000000E"), { directory: "", task: null })
      assert.deepStrictEqual(briefs.get("ses_ffffffffffff0000000000000F"), { directory: "", task: null })
      assert.deepStrictEqual(briefs.get("ses_1111111111110000000000001A"), { directory: "", task: null })
      assert.isUndefined(briefs.get("ses_00000000000000000000000000"))
      assert.strictEqual((yield* db.session.sessionBriefs([])).size, 0)
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )
  it.effect(
    "a notice for a session nobody started writes no row; one for a session its entry started is pending, claimed once, and dropped once the entry has no process",
    () =>
      memory(
        Effect.gen(function* () {
          const db = yield* stores

          const sql = yield* SqlClient.SqlClient

          const noticeStatus = (content: string) =>
            Effect.map(
              sql<{ status: string }>`SELECT status FROM inbox
              WHERE about_session_id = 'ses_aaaaaaaaaaaa0000000000000A' AND sender_type = 'vibest' AND text = ${noticeEnvelope(content)}`,
              (rows) => rows.map((row) => row.status).join(),
            )

          yield* db.session.insertSession(
            session("ses_bbbbbbbbbbbb0000000000000B", { executionState: "open" }),
            yield* projectOf("r"),
          )
          assert.isUndefined(yield* db.inbox.insertInbox({ sessionId: "ses_bbbbbbbbbbbb0000000000000B", text: "m" }))
          const entry = yield* db.session.startRoot(yield* projectOf("r"), "pi", place, ENTRY)
          yield* db.session.insertSession(session("ses_aaaaaaaaaaaa0000000000000A"), yield* projectOf("r"), {
            parentSessionId: entry.sessionId,
          })

          const row = yield* db.inbox.insertInbox({
            sessionId: "ses_aaaaaaaaaaaa0000000000000A",
            text: "hi",
          })

          assert.strictEqual(row!.status, "pending")
          assert.deepStrictEqual(yield* db.inbox.claim(row!.recipient!, [row!.id]), [row!.id])
          assert.deepStrictEqual(yield* db.inbox.claim(row!.recipient!, [row!.id]), [])
          const execution = (yield* db.session.startExecution(row!.recipient!, 1)).execution
          yield* db.inbox.setInboxStatus(row!.recipient!, [row!.id], "delivered", "delivering", execution)
          assert.strictEqual(yield* noticeStatus("hi"), "delivered")
          yield* db.inbox.insertInbox({
            sessionId: "ses_aaaaaaaaaaaa0000000000000A",
            text: "n",
          })
          yield* db.session.endProcess(entry.sessionId, "exited", undefined)
          assert.strictEqual(yield* noticeStatus("n"), "pending")
        }),
      ),
  )

  it.effect("endProcess naming a process that is no longer the session's current one ends nothing", () =>
    memory(
      Effect.gen(function* () {
        const db = yield* stores

        const project = yield* projectOf("r")
        const first = yield* db.session.startRoot(project, "claude", place, ENTRY)
        const old = (yield* db.session.getSession(first.sessionId))!.process!.id
        yield* db.session.startRoot(project, "claude", place, { ...ENTRY, targetSessionId: first.sessionId })
        assert.isFalse(yield* db.session.endProcess(first.sessionId, "exited", old))
        assert.isNull((yield* db.session.getSession(first.sessionId))!.process!.endedAt)
      }),
    ),
  )

  it.effect(
    "a session resumes a conversation only once a turn actually began on it, not on not_started, unstarted failure, or a reported id alone",
    () =>
      memory(
        Effect.gen(function* () {
          const db = yield* stores

          const project = yield* projectOf("r")
          const entry = yield* db.session.startRoot(project, "claude", place, ENTRY)
          const id = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
          yield* db.session.insertSession(session(id, { harnessId: "claude", harnessSessionId: "pre" }), project, {
            parentSessionId: entry.sessionId,
          })
          const { execution } = yield* db.session.startExecution(id, 1)
          assert.isFalse(yield* db.session.canResumeConversation(id, "pre"))
          yield* db.session.acceptExecution(id, execution)
          assert.isTrue(yield* db.session.canResumeConversation(id, "pre"))

          const notStarted = Session.Id.make("ses_bbbbbbbbbbbb0000000000000B")
          yield* db.session.insertSession(
            session(notStarted, { harnessId: "claude", harnessSessionId: "ns" }),
            project,
            {
              parentSessionId: entry.sessionId,
            },
          )
          const { execution: ns } = yield* db.session.startExecution(notStarted, 1)
          yield* db.session.closeExecution(notStarted, ns, "not_started")
          assert.isFalse(yield* db.session.canResumeConversation(notStarted, "ns"))
          assert.isUndefined(yield* db.session.conversationOf(notStarted, "claude", null))

          const unstartedFailed = Session.Id.make("ses_dddddddddddd0000000000000D")
          yield* db.session.insertSession(
            session(unstartedFailed, { harnessId: "claude", harnessSessionId: "uf" }),
            project,
            { parentSessionId: entry.sessionId },
          )
          const { execution: uf } = yield* db.session.startExecution(unstartedFailed, 1)
          yield* db.session.closeExecution(unstartedFailed, uf, "failed", { failure: { message: "never began" } })
          assert.isFalse(yield* db.session.canResumeConversation(unstartedFailed, "uf"))
          assert.isUndefined(yield* db.session.conversationOf(unstartedFailed, "claude", null))

          const ended = "ses_cccccccccccc0000000000000C"
          yield* db.session.insertSession(session(ended, { harnessId: "claude", harnessSessionId: "old" }), project, {
            parentSessionId: entry.sessionId,
          })
          yield* db.session.startExecution(ended, 1)
          yield* complete(db, ended)
          assert.isTrue(yield* db.session.canResumeConversation(ended, "old"))

          assert.isFalse(yield* db.session.canResumeConversation(entry.sessionId, "c1"))
          yield* db.session.noteConversation(entry.sessionId, "c1")
          assert.isFalse(yield* db.session.canResumeConversation(entry.sessionId, "c1"))
          assert.isNull(
            (yield* db.session.startRoot(project, "claude", place, { ...ENTRY, targetSessionId: entry.sessionId }))
              .harnessSessionId,
          )
          yield* db.session.noteConversation(entry.sessionId, "c1")
          const { execution: rootTurn } = yield* db.session.startExecution(entry.sessionId, 1)
          yield* db.session.acceptExecution(entry.sessionId, rootTurn)
          assert.isTrue(yield* db.session.canResumeConversation(entry.sessionId, "c1"))
          assert.strictEqual(
            (yield* db.session.startRoot(project, "claude", place, { ...ENTRY, targetSessionId: entry.sessionId }))
              .harnessSessionId,
            "c1",
          )
        }),
      ),
  )

  it.effect("a reserved launch input on a finished execution is not work still waiting", () =>
    memory(
      Effect.gen(function* () {
        const db = yield* stores

        const id = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
        const project = yield* projectOf("r")
        yield* db.session.insertSession(session(id), project, { cwd: "/w", task: "do it" })
        yield* db.session.startExecution(id, 1)
        yield* db.inbox.linkTask(id)
        const execution = yield* db.session.openExecution(id)
        yield* db.session.closeExecution(id, execution!, "completed", {})
        assert.isFalse(yield* db.inbox.waitingOn(id))
        yield* db.inbox.sendOnce(id, "queued", { type: "user" })
        assert.isTrue(yield* db.inbox.waitingOn(id))
      }),
    ),
  )

  it.effect("a session cancelled before it launches did not receive its first message", () =>
    memory(
      Effect.gen(function* () {
        const db = yield* stores

        const sql = yield* SqlClient.SqlClient
        const id = Session.Id.make("ses_aaaaaaaaaaaa0000000000000A")
        yield* db.session.insertSession(session(id), yield* projectOf("r"), { cwd: "/w", task: "do it" })
        yield* db.session.endUnstarted(id, "did not start")
        assert.deepStrictEqual(
          yield* sql<{ status: string }>`SELECT status FROM inbox WHERE recipient_session_id = ${id}`,
          [{ status: "dropped" }],
        )
        assert.deepStrictEqual(
          yield* sql<{
            n: number
          }>`SELECT count(*) AS n FROM event WHERE aggregate_id = ${id} AND type = 'session.inbox.delivered.1'`,
          [{ n: 0 }],
        )
      }),
    ),
  )

  it.effect("moving a project whose path has a non-BMP character carries its child session directories along", () =>
    Effect.gen(function* () {
      const db = yield* stores

      const from = "/tmp/😀repo"
      const project = yield* projectOf(from)
      yield* db.session.insertSession(session("ses_aaaaaaaaaaaa0000000000000A"), project, { cwd: `${from}/sub` })
      yield* db.project.moveProject(project, "/tmp/moved", [])
      assert.strictEqual(yield* db.session.sessionDirectory("ses_aaaaaaaaaaaa0000000000000A"), "/tmp/moved/sub")
    }).pipe(Effect.provide(databaseWithBusAndSql(memorySqlOnly))),
  )
})
